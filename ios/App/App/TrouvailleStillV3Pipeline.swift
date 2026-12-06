import Foundation
import Metal
import os
import simd

struct TrouvailleStillUniforms {
  var u0: SIMD4<Float> // (outW, outH, seed, hasLut)
  var u1: SIMD4<Float> // frameRect in GL convention: (x, 1 - y - h, w, h)
  var u2: SIMD4<Float> // (vignette, ca, cornerSoftness, preGrainSoften)
  var u3: SIMD4<Float> // (detail, skinFinish, halation, bloom)
  var u4: SIMD4<Float> // (grain, grainSize, colorGrain, mono)
  var u5: SIMD4<Float> // (ccdMode, flashFired, flashFalloffEV, hasMask)
  var u6: SIMD4<Float> // (leakMode, leakStrength, flareMode, flareStrength)
  var u7: SIMD4<Float> // (lensMode, lensStrength, lutSize, 0)
  var u8: SIMD4<Float> // (smartLocalContrast, clarity, opticalToe, proToneStrength)
  var u9: SIMD4<Float> // strip tiling: base=(srcY0, writeY0, rows, endY), composite=(stripY0, stripSrcH, dstY0, dstY1), full=(0,0,0,0)
}

struct StillBlurParams {
  var p: SIMD4<Float> // (dirX, dirY, step, 0)
}

struct OpticalBokehUniforms {
  var p0: SIMD4<Float> // (imgW, imgH, focusX, focusY)
  var p1: SIMD4<Float> // (apertureStrength, maxRadiusPx, 0, 0)
}

/// Full-resolution 16-bit half-float Metal port of WebGL2 `v3Pipeline.ts` still export.
/// Runs tetrahedral 3D LUT sampling, subject-aware Xenon flash & skin protection, dual-scale
/// 1/4 + 1/8 halation & Pro-Mist bloom, half-res skin finish blur, organic 3D film grain / CCD,
/// GPU optics (leaks, flares, lenses, gels, dust), CA, vignette, and TPDF dithering.
final class TrouvailleStillV3Pipeline {
  let device: MTLDevice
  let commandQueue: MTLCommandQueue

  private let lumaExtractPSO: MTLComputePipelineState
  private let basePSO: MTLComputePipelineState
  private let extractPSO: MTLComputePipelineState
  private let blurPSO: MTLComputePipelineState
  private let compositePSO: MTLComputePipelineState
  private let bokehPSO: MTLComputePipelineState
  private let dummyLutTexture: MTLTexture
  private let dummyMaskTexture: MTLTexture

  init?(device: MTLDevice, commandQueue: MTLCommandQueue) {
    self.device = device
    self.commandQueue = commandQueue
    guard let library = device.makeDefaultLibrary(),
          let fLuma = library.makeFunction(name: "stillv3_luma_extract"),
          let fBase = library.makeFunction(name: "stillv3_base"),
          let fExtract = library.makeFunction(name: "stillv3_extract"),
          let fBlur = library.makeFunction(name: "stillv3_blur"),
          let fComp = library.makeFunction(name: "stillv3_composite"),
          let fBokeh = library.makeFunction(name: "stillv3_optical_bokeh"),
          let psoLuma = try? device.makeComputePipelineState(function: fLuma),
          let psoBase = try? device.makeComputePipelineState(function: fBase),
          let psoExtract = try? device.makeComputePipelineState(function: fExtract),
          let psoBlur = try? device.makeComputePipelineState(function: fBlur),
          let psoComp = try? device.makeComputePipelineState(function: fComp),
          let psoBokeh = try? device.makeComputePipelineState(function: fBokeh) else {
      return nil
    }
    self.lumaExtractPSO = psoLuma
    self.basePSO = psoBase
    self.extractPSO = psoExtract
    self.blurPSO = psoBlur
    self.compositePSO = psoComp
    self.bokehPSO = psoBokeh

    // 2x2x2 identity .rgba16Float 3D LUT (0.0h = 0x0000, 1.0h = 0x3C00)
    let lutDesc = MTLTextureDescriptor()
    lutDesc.textureType = .type3D
    lutDesc.pixelFormat = .rgba16Float
    lutDesc.width = 2
    lutDesc.height = 2
    lutDesc.depth = 2
    lutDesc.usage = [.shaderRead]
    lutDesc.storageMode = .shared
    guard let dummyLut = device.makeTexture(descriptor: lutDesc) else { return nil }
    var idHalf = [UInt16](repeating: 0, count: 2 * 2 * 2 * 4)
    for b in 0..<2 {
      for g in 0..<2 {
        for r in 0..<2 {
          let idx = ((b * 2 + g) * 2 + r) * 4
          idHalf[idx] = r == 0 ? 0x0000 : 0x3C00
          idHalf[idx + 1] = g == 0 ? 0x0000 : 0x3C00
          idHalf[idx + 2] = b == 0 ? 0x0000 : 0x3C00
          idHalf[idx + 3] = 0x3C00
        }
      }
    }
    idHalf.withUnsafeBytes { ptr in
      guard let base = ptr.baseAddress else { return }
      dummyLut.replace(
        region: MTLRegionMake3D(0, 0, 0, 2, 2, 2),
        mipmapLevel: 0,
        slice: 0,
        withBytes: base,
        bytesPerRow: 2 * 8,
        bytesPerImage: 2 * 2 * 8
      )
    }
    self.dummyLutTexture = dummyLut

    // 1x1 black fallback mask texture
    let maskDesc = MTLTextureDescriptor.texture2DDescriptor(
      pixelFormat: .rgba8Unorm,
      width: 1,
      height: 1,
      mipmapped: false
    )
    maskDesc.usage = [.shaderRead]
    maskDesc.storageMode = .shared
    guard let dummyMask = device.makeTexture(descriptor: maskDesc) else { return nil }
    var blackPx: [UInt8] = [0, 0, 0, 255]
    dummyMask.replace(
      region: MTLRegionMake2D(0, 0, 1, 1),
      mipmapLevel: 0,
      withBytes: &blackPx,
      bytesPerRow: 4
    )
    self.dummyMaskTexture = dummyMask
  }

  private func dispatch(encoder: MTLComputeCommandEncoder, pso: MTLComputePipelineState, width: Int, height: Int) {
    let w = max(1, pso.threadExecutionWidth)
    let h = max(1, pso.maxTotalThreadsPerThreadgroup / w)
    let tgSize = MTLSize(width: w, height: h, depth: 1)
    let gridGroups = MTLSize(width: (width + w - 1) / w, height: (height + h - 1) / h, depth: 1)
    encoder.setComputePipelineState(pso)
    encoder.dispatchThreadgroups(gridGroups, threadsPerThreadgroup: tgSize)
  }

  private func makePrivateTexture(width: Int, height: Int) -> MTLTexture? {
    let desc = MTLTextureDescriptor.texture2DDescriptor(
      pixelFormat: .rgba16Float,
      width: max(1, width),
      height: max(1, height),
      mipmapped: false
    )
    desc.storageMode = .private
    desc.usage = [.shaderRead, .shaderWrite]
    return device.makeTexture(descriptor: desc)
  }

  private func encodeBlur(
    encoder: MTLComputeCommandEncoder,
    source: MTLTexture,
    destination: MTLTexture,
    dirX: Float,
    dirY: Float,
    step: Float
  ) {
    var bp = StillBlurParams(p: SIMD4<Float>(dirX, dirY, step, 0.0))
    encoder.setTexture(source, index: 0)
    encoder.setTexture(destination, index: 1)
    encoder.setBytes(&bp, length: MemoryLayout<StillBlurParams>.stride, index: 1)
    dispatch(encoder: encoder, pso: blurPSO, width: destination.width, height: destination.height)
  }

  /// Applies true optical disc-of-confusion bokeh using a normalized disparity texture or subject mask before film grading.
  @discardableResult
  func encodeOpticalBokeh(
    source: MTLTexture,
    destination: MTLTexture,
    depth: MTLTexture,
    focusX: Float,
    focusY: Float,
    aperture: Float,
    subjectMode: Bool = false,
    commandBuffer: MTLCommandBuffer
  ) -> Bool {
    let dstW = destination.width
    let dstH = destination.height
    guard dstW > 1, dstH > 1, let enc = commandBuffer.makeComputeCommandEncoder() else {
      return false
    }
    let clampedF = max(1.4, min(16.0, aperture))
    let strength: Float
    if clampedF >= 15.8 {
      strength = 0.0
    } else {
      let norm = max(0.0, min(1.0, (log2(16.0) - log2(clampedF)) / (log2(16.0) - log2(1.4))))
      strength = powf(norm, 1.15)
    }
    let maxRadiusPx = max(0.0, min(64.0, Float(min(dstW, dstH)) * 0.026 * strength))
    var params = OpticalBokehUniforms(
      p0: SIMD4<Float>(Float(dstW), Float(dstH), max(0.0, min(1.0, focusX)), max(0.0, min(1.0, focusY))),
      p1: SIMD4<Float>(strength, maxRadiusPx, subjectMode ? 1.0 : 0.0, 0.0)
    )
    enc.setTexture(source, index: 0)
    enc.setTexture(depth, index: 1)
    enc.setTexture(destination, index: 2)
    enc.setBytes(&params, length: MemoryLayout<OpticalBokehUniforms>.stride, index: 0)
    dispatch(encoder: enc, pso: bokehPSO, width: dstW, height: dstH)
    enc.endEncoding()
    return true
  }

  /// Encodes the full 5-pass Still V3 pipeline into `commandBuffer`.
  /// Safe when `destination === source` (uses separate compute encoders per pass).
  @discardableResult
  func encode(
    source: MTLTexture,
    destination: MTLTexture,
    lut: MTLTexture?,
    mask: MTLTexture?,
    uniforms inputUniforms: TrouvailleStillUniforms,
    commandBuffer: MTLCommandBuffer
  ) -> Bool {
    let dstW = destination.width
    let dstH = destination.height
    guard dstW > 1, dstH > 1 else { return false }

    let halW = max(16, Int(round(Double(dstW) * 0.25)))
    let halH = max(16, Int(round(Double(dstH) * 0.25)))
    let bloomW = max(8, Int(round(Double(dstW) * 0.125)))
    let bloomH = max(8, Int(round(Double(dstH) * 0.125)))

    guard let baseTex = makePrivateTexture(width: dstW, height: dstH),
          let halA = makePrivateTexture(width: halW, height: halH),
          let halB = makePrivateTexture(width: halW, height: halH),
          let bloomA = makePrivateTexture(width: bloomW, height: bloomH),
          let bloomB = makePrivateTexture(width: bloomW, height: bloomH) else {
      return false
    }

    var u = inputUniforms
    let shortEdge = max(1.0, Float(min(dstW, dstH)))
    let halStep = max(0.25, (shortEdge * 0.25) / 280.0)
    let bloomStep = max(0.25, (shortEdge * 0.125) / 72.0)

    // Pass 0: Coarse 1/10-res blurred luminance moments (Smart Local Contrast, Clarity, or Guided-Filter Pro Tone)
    var lumaBlurTex: MTLTexture = dummyMaskTexture
    if u.u8.x > 0.001 || u.u8.y > 0.001 || u.u8.w > 0.001 {
      let lumaW = max(8, Int(round(Double(dstW) / 10.0)))
      let lumaH = max(8, Int(round(Double(dstH) / 10.0)))
      if let lumaA = makePrivateTexture(width: lumaW, height: lumaH),
         let lumaB = makePrivateTexture(width: lumaW, height: lumaH),
         let encLuma = commandBuffer.makeComputeCommandEncoder() {
        encLuma.setTexture(source, index: 0)
        encLuma.setTexture(lumaA, index: 1)
        dispatch(encoder: encLuma, pso: lumaExtractPSO, width: lumaW, height: lumaH)
        encodeBlur(encoder: encLuma, source: lumaA, destination: lumaB, dirX: 1.0 / Float(lumaW), dirY: 0.0, step: 1.65)
        encodeBlur(encoder: encLuma, source: lumaB, destination: lumaA, dirX: 0.0, dirY: 1.0 / Float(lumaH), step: 1.65)
        encLuma.endEncoding()
        lumaBlurTex = lumaA
      }
    }

    // Pass 1: Base grade (Local Contrast/Clarity + Xenon flash + Tetrahedral 3D LUT + Skin protect) -> baseTex
    guard let enc1 = commandBuffer.makeComputeCommandEncoder() else { return false }
    enc1.setTexture(source, index: 0)
    enc1.setTexture(lut ?? dummyLutTexture, index: 1)
    enc1.setTexture(mask ?? dummyMaskTexture, index: 2)
    enc1.setTexture(baseTex, index: 3)
    enc1.setTexture(lumaBlurTex, index: 4)
    enc1.setBytes(&u, length: MemoryLayout<TrouvailleStillUniforms>.stride, index: 0)
    dispatch(encoder: enc1, pso: basePSO, width: dstW, height: dstH)
    enc1.endEncoding()

    // Pass 2, 3, 4: Quarter-res extract + halation blur + 1/8-res wide bloom chain
    guard let encGlow = commandBuffer.makeComputeCommandEncoder() else { return false }
    encGlow.setTexture(baseTex, index: 0)
    encGlow.setTexture(halA, index: 1)
    dispatch(encoder: encGlow, pso: extractPSO, width: halW, height: halH)

    encodeBlur(encoder: encGlow, source: halA, destination: halB, dirX: 1.0 / Float(halW), dirY: 0.0, step: halStep)
    encodeBlur(encoder: encGlow, source: halB, destination: halA, dirX: 0.0, dirY: 1.0 / Float(halH), step: halStep)

    encodeBlur(encoder: encGlow, source: halA, destination: bloomA, dirX: 1.0 / Float(bloomW), dirY: 0.0, step: bloomStep)
    encodeBlur(encoder: encGlow, source: bloomA, destination: bloomB, dirX: 0.0, dirY: 1.0 / Float(bloomH), step: bloomStep)
    encodeBlur(encoder: encGlow, source: bloomB, destination: bloomA, dirX: 1.0 / Float(bloomW), dirY: 0.0, step: bloomStep * 1.35)
    encodeBlur(encoder: encGlow, source: bloomA, destination: bloomB, dirX: 0.0, dirY: 1.0 / Float(bloomH), step: bloomStep * 1.35)
    encodeBlur(encoder: encGlow, source: bloomB, destination: bloomA, dirX: 1.0 / Float(bloomW), dirY: 0.0, step: bloomStep * 0.75)
    encGlow.endEncoding()

    // Pass 4b: Half-res edge-preserving skin finish & chroma denoise blur (when skinFinish or proToneStrength active with mask)
    var skinBlurTex: MTLTexture = baseTex
    if (u.u3.y > 0.001 || u.u8.w > 0.001) && u.u5.w > 0.5 {
      let skinW = max(16, Int(round(Double(dstW) * 0.5)))
      let skinH = max(16, Int(round(Double(dstH) * 0.5)))
      if let skinA = makePrivateTexture(width: skinW, height: skinH),
         let skinB = makePrivateTexture(width: skinW, height: skinH),
         let encSkin = commandBuffer.makeComputeCommandEncoder() {
        let skinStep = max(0.5, min(2.6, Float(min(skinW, skinH)) / 420.0))
        encodeBlur(encoder: encSkin, source: baseTex, destination: skinB, dirX: 1.0 / Float(skinW), dirY: 0.0, step: skinStep)
        encodeBlur(encoder: encSkin, source: skinB, destination: skinA, dirX: 0.0, dirY: 1.0 / Float(skinH), step: skinStep)
        encSkin.endEncoding()
        skinBlurTex = skinA
      }
    }

    // Pass 5: Full V3 Composite -> destination
    guard let encComp = commandBuffer.makeComputeCommandEncoder() else { return false }
    encComp.setTexture(baseTex, index: 0)
    encComp.setTexture(halA, index: 1)
    encComp.setTexture(bloomA, index: 2)
    encComp.setTexture(skinBlurTex, index: 3)
    encComp.setTexture(destination, index: 4)
    encComp.setTexture(baseTex, index: 5)
    encComp.setBytes(&u, length: MemoryLayout<TrouvailleStillUniforms>.stride, index: 0)
    dispatch(encoder: encComp, pso: compositePSO, width: dstW, height: dstH)
    encComp.endEncoding()

    return true
  }

  /// Runs full-frame Still V3 when headroom allows, or memory-safe horizontal strip tiling
  /// (e.g. 48MP exports under Jetsam pressure). Commits `setupCommandBuffer` internally.
  @discardableResult
  func render(
    source: MTLTexture,
    destination: MTLTexture,
    lut: MTLTexture?,
    mask: MTLTexture?,
    uniforms inputUniforms: TrouvailleStillUniforms,
    setupCommandBuffer: MTLCommandBuffer
  ) -> Bool {
    let dstW = destination.width
    let dstH = destination.height
    guard dstW > 1, dstH > 1 else { return false }

    let needed = UInt64(dstW) * UInt64(dstH) * 8 * 3
    var avail: UInt64 = UInt64.max
    if #available(iOS 13.0, *) {
      avail = UInt64(os_proc_available_memory())
    }

    if avail > (needed * 13) / 10 {
      var fullUniforms = inputUniforms
      fullUniforms.u9 = .zero
      guard encode(
        source: source,
        destination: destination,
        lut: lut,
        mask: mask,
        uniforms: fullUniforms,
        commandBuffer: setupCommandBuffer
      ) else {
        return false
      }
      setupCommandBuffer.commit()
      setupCommandBuffer.waitUntilCompleted()
      return setupCommandBuffer.error == nil
    }

    // Finish rendering `source` and `mask` before strip passes read them across command buffers.
    setupCommandBuffer.commit()
    setupCommandBuffer.waitUntilCompleted()
    guard setupCommandBuffer.error == nil else { return false }

    return encodeStripTiled(
      source: source,
      destination: destination,
      lut: lut,
      mask: mask,
      uniforms: inputUniforms
    )
  }

  /// Strip-tiled Still V3: avoids allocating a full-res `baseTex` (384 MB at 48MP).
  /// Keeps a 1/2-res base prepass for low-res glow/skin/out-of-margin fallback, then
  /// processes horizontal strips of `stripH = 1024` px with `margin = 128` px overlap.
  private func encodeStripTiled(
    source: MTLTexture,
    destination: MTLTexture,
    lut: MTLTexture?,
    mask: MTLTexture?,
    uniforms inputUniforms: TrouvailleStillUniforms
  ) -> Bool {
    let dstW = destination.width
    let dstH = destination.height
    let halfW = max(16, Int(round(Double(dstW) * 0.5)))
    let halfH = max(16, Int(round(Double(dstH) * 0.5)))
    let halW = max(16, Int(round(Double(dstW) * 0.25)))
    let halH = max(16, Int(round(Double(dstH) * 0.25)))
    let bloomW = max(8, Int(round(Double(dstW) * 0.125)))
    let bloomH = max(8, Int(round(Double(dstH) * 0.125)))

    // shortcut: glow from half-res base in strip mode; full-res glow when memory allows
    var prepassResult: (luma: MTLTexture, baseHalf: MTLTexture, hal: MTLTexture, bloom: MTLTexture, skin: MTLTexture)?
    do {
      guard let baseHalfTex = makePrivateTexture(width: halfW, height: halfH),
            let halA = makePrivateTexture(width: halW, height: halH),
            let halB = makePrivateTexture(width: halW, height: halH),
            let bloomA = makePrivateTexture(width: bloomW, height: bloomH),
            let bloomB = makePrivateTexture(width: bloomW, height: bloomH),
            let preCB = commandQueue.makeCommandBuffer() else {
        return false
      }

      var preU = inputUniforms
      preU.u9 = .zero
      let shortEdge = max(1.0, Float(min(dstW, dstH)))
      let halStep = max(0.25, (shortEdge * 0.25) / 280.0)
      let bloomStep = max(0.25, (shortEdge * 0.125) / 72.0)

      var lumaBlurTex: MTLTexture = dummyMaskTexture
      if preU.u8.x > 0.001 || preU.u8.y > 0.001 || preU.u8.w > 0.001 {
        let lumaW = max(8, Int(round(Double(dstW) / 10.0)))
        let lumaH = max(8, Int(round(Double(dstH) / 10.0)))
        if let lumaA = makePrivateTexture(width: lumaW, height: lumaH),
           let lumaB = makePrivateTexture(width: lumaW, height: lumaH),
           let encLuma = preCB.makeComputeCommandEncoder() {
          encLuma.setTexture(source, index: 0)
          encLuma.setTexture(lumaA, index: 1)
          dispatch(encoder: encLuma, pso: lumaExtractPSO, width: lumaW, height: lumaH)
          encodeBlur(encoder: encLuma, source: lumaA, destination: lumaB, dirX: 1.0 / Float(lumaW), dirY: 0.0, step: 1.65)
          encodeBlur(encoder: encLuma, source: lumaB, destination: lumaA, dirX: 0.0, dirY: 1.0 / Float(lumaH), step: 1.65)
          encLuma.endEncoding()
          lumaBlurTex = lumaA
        }
      }

      guard let encBase = preCB.makeComputeCommandEncoder() else { return false }
      encBase.setTexture(source, index: 0)
      encBase.setTexture(lut ?? dummyLutTexture, index: 1)
      encBase.setTexture(mask ?? dummyMaskTexture, index: 2)
      encBase.setTexture(baseHalfTex, index: 3)
      encBase.setTexture(lumaBlurTex, index: 4)
      encBase.setBytes(&preU, length: MemoryLayout<TrouvailleStillUniforms>.stride, index: 0)
      dispatch(encoder: encBase, pso: basePSO, width: halfW, height: halfH)
      encBase.endEncoding()

      guard let encGlow = preCB.makeComputeCommandEncoder() else { return false }
      encGlow.setTexture(baseHalfTex, index: 0)
      encGlow.setTexture(halA, index: 1)
      dispatch(encoder: encGlow, pso: extractPSO, width: halW, height: halH)
      encodeBlur(encoder: encGlow, source: halA, destination: halB, dirX: 1.0 / Float(halW), dirY: 0.0, step: halStep)
      encodeBlur(encoder: encGlow, source: halB, destination: halA, dirX: 0.0, dirY: 1.0 / Float(halH), step: halStep)
      encodeBlur(encoder: encGlow, source: halA, destination: bloomA, dirX: 1.0 / Float(bloomW), dirY: 0.0, step: bloomStep)
      encodeBlur(encoder: encGlow, source: bloomA, destination: bloomB, dirX: 0.0, dirY: 1.0 / Float(bloomH), step: bloomStep)
      encodeBlur(encoder: encGlow, source: bloomB, destination: bloomA, dirX: 1.0 / Float(bloomW), dirY: 0.0, step: bloomStep * 1.35)
      encodeBlur(encoder: encGlow, source: bloomA, destination: bloomB, dirX: 0.0, dirY: 1.0 / Float(bloomH), step: bloomStep * 1.35)
      encodeBlur(encoder: encGlow, source: bloomB, destination: bloomA, dirX: 1.0 / Float(bloomW), dirY: 0.0, step: bloomStep * 0.75)
      encGlow.endEncoding()

      var skinBlurTex: MTLTexture = baseHalfTex
      if (preU.u3.y > 0.001 || preU.u8.w > 0.001) && preU.u5.w > 0.5 {
        if let skinA = makePrivateTexture(width: halfW, height: halfH),
           let skinB = makePrivateTexture(width: halfW, height: halfH),
           let encSkin = preCB.makeComputeCommandEncoder() {
          let skinStep = max(0.5, min(2.6, Float(min(halfW, halfH)) / 420.0))
          encodeBlur(encoder: encSkin, source: baseHalfTex, destination: skinB, dirX: 1.0 / Float(halfW), dirY: 0.0, step: skinStep)
          encodeBlur(encoder: encSkin, source: skinB, destination: skinA, dirX: 0.0, dirY: 1.0 / Float(halfH), step: skinStep)
          encSkin.endEncoding()
          skinBlurTex = skinA
        }
      }

      preCB.commit()
      preCB.waitUntilCompleted()
      guard preCB.error == nil else { return false }
      prepassResult = (luma: lumaBlurTex, baseHalf: baseHalfTex, hal: halA, bloom: bloomA, skin: skinBlurTex)
    }

    guard let pre = prepassResult else { return false }

    let stripH = 1024
    let margin = 128
    let maxStripTexH = min(dstH, stripH + margin * 2)
    guard let baseStripTex = makePrivateTexture(width: dstW, height: maxStripTexH),
          let baseCarryTex = makePrivateTexture(width: dstW, height: min(margin, dstH)) else {
      return false
    }

    var dstY0 = 0
    while dstY0 < dstH {
      let dstY1 = min(dstH, dstY0 + stripH)
      let stripSrcY0 = max(0, dstY0 - margin)
      let stripSrcY1 = min(dstH, dstY1 + margin)
      let carryRows = dstY0 - stripSrcY0
      let baseRowsToCompute = stripSrcY1 - dstY0
      let stripSrcH = stripSrcY1 - stripSrcY0

      guard let stripCB = commandQueue.makeCommandBuffer() else { return false }

      // Carry the bottom `margin` graded rows from the previous strip so in-place
      // `source === destination` writes never corrupt the overlap region.
      if carryRows > 0 {
        guard let blitIn = stripCB.makeBlitCommandEncoder() else { return false }
        blitIn.copy(
          from: baseCarryTex,
          sourceSlice: 0,
          sourceLevel: 0,
          sourceOrigin: MTLOrigin(x: 0, y: 0, z: 0),
          sourceSize: MTLSize(width: dstW, height: carryRows, depth: 1),
          to: baseStripTex,
          destinationSlice: 0,
          destinationLevel: 0,
          destinationOrigin: MTLOrigin(x: 0, y: 0, z: 0)
        )
        blitIn.endEncoding()
      }

      var baseU = inputUniforms
      baseU.u9 = SIMD4<Float>(Float(dstY0), Float(carryRows), Float(baseRowsToCompute), Float(stripSrcY1))
      guard let encBase = stripCB.makeComputeCommandEncoder() else { return false }
      encBase.setTexture(source, index: 0)
      encBase.setTexture(lut ?? dummyLutTexture, index: 1)
      encBase.setTexture(mask ?? dummyMaskTexture, index: 2)
      encBase.setTexture(baseStripTex, index: 3)
      encBase.setTexture(pre.luma, index: 4)
      encBase.setBytes(&baseU, length: MemoryLayout<TrouvailleStillUniforms>.stride, index: 0)
      dispatch(encoder: encBase, pso: basePSO, width: dstW, height: baseRowsToCompute)
      encBase.endEncoding()

      if dstY1 < dstH {
        let nextCarry = min(margin, dstY1 - stripSrcY0)
        let carrySrcLocalY = (dstY1 - nextCarry) - stripSrcY0
        if nextCarry > 0, let blitOut = stripCB.makeBlitCommandEncoder() {
          blitOut.copy(
            from: baseStripTex,
            sourceSlice: 0,
            sourceLevel: 0,
            sourceOrigin: MTLOrigin(x: 0, y: carrySrcLocalY, z: 0),
            sourceSize: MTLSize(width: dstW, height: nextCarry, depth: 1),
            to: baseCarryTex,
            destinationSlice: 0,
            destinationLevel: 0,
            destinationOrigin: MTLOrigin(x: 0, y: 0, z: 0)
          )
          blitOut.endEncoding()
        }
      }

      var compU = inputUniforms
      compU.u9 = SIMD4<Float>(Float(stripSrcY0), Float(stripSrcH), Float(dstY0), Float(dstY1))
      guard let encComp = stripCB.makeComputeCommandEncoder() else { return false }
      encComp.setTexture(baseStripTex, index: 0)
      encComp.setTexture(pre.hal, index: 1)
      encComp.setTexture(pre.bloom, index: 2)
      encComp.setTexture(pre.skin, index: 3)
      encComp.setTexture(destination, index: 4)
      encComp.setTexture(pre.baseHalf, index: 5)
      encComp.setBytes(&compU, length: MemoryLayout<TrouvailleStillUniforms>.stride, index: 0)
      dispatch(encoder: encComp, pso: compositePSO, width: dstW, height: dstY1 - dstY0)
      encComp.endEncoding()

      stripCB.commit()
      stripCB.waitUntilCompleted()
      guard stripCB.error == nil else { return false }

      dstY0 = dstY1
    }

    return true
  }
}
