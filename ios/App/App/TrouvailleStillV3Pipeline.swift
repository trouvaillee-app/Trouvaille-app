import Foundation
import Metal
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
  var u8: SIMD4<Float> // (smartLocalContrast, clarity, 0, 0)
}

struct StillBlurParams {
  var p: SIMD4<Float> // (dirX, dirY, step, 0)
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
          let psoLuma = try? device.makeComputePipelineState(function: fLuma),
          let psoBase = try? device.makeComputePipelineState(function: fBase),
          let psoExtract = try? device.makeComputePipelineState(function: fExtract),
          let psoBlur = try? device.makeComputePipelineState(function: fBlur),
          let psoComp = try? device.makeComputePipelineState(function: fComp) else {
      return nil
    }
    self.lumaExtractPSO = psoLuma
    self.basePSO = psoBase
    self.extractPSO = psoExtract
    self.blurPSO = psoBlur
    self.compositePSO = psoComp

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

    // Pass 0: Coarse 1/10-res blurred log2-luminance (only when Smart Local Contrast or Clarity is active)
    var lumaBlurTex: MTLTexture = dummyMaskTexture
    if u.u8.x > 0.001 || u.u8.y > 0.001 {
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

    // Pass 4b: Half-res edge-preserving skin finish blur (only when skinFinish > 0.001 && hasMask)
    var skinBlurTex: MTLTexture = baseTex
    if u.u3.y > 0.001 && u.u5.w > 0.5 {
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
    encComp.setBytes(&u, length: MemoryLayout<TrouvailleStillUniforms>.stride, index: 0)
    dispatch(encoder: encComp, pso: compositePSO, width: dstW, height: dstH)
    encComp.endEncoding()

    return true
  }
}
