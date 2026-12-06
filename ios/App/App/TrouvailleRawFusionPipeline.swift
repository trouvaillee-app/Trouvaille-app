import CoreImage
import Foundation
import Metal
import simd

struct RawFusionDownParams {
  var p0: SIMD4<Float> // (isRgbSource, applySqrtLuma, evScale, 0)
}

struct RawFusionAlignParams {
  var p0: SIMD4<Float> // (imgW, imgH, tileCols, tileRows)
  var p1: SIMD4<Float> // (hasPrevShift, searchRadius, 0, 0)
}

struct RawFusionMergeParams {
  var p0: SIMD4<Float> // (imgW, imgH, tileCols, tileRows)
  var p1: SIMD4<Float> // (evScale, noiseSigma, weightBoost, 0)
}

struct RawFusionFinalizeParams {
  var p0: SIMD4<Float> // (imgW, imgH, gainW, gainH)
  var p1: SIMD4<Float> // (caCancelOrNormAlpha, opticalToe, agxKnee, maxGainStops)
}

/// Multi-frame 16-bit linear Bayer RAW alignment, robust Cauchy burst fusion, highlight bracket merge,
/// optical radial CA cancel, AgX tone mapping, and quarter-res Apple/ISO HDR Gain Map synthesis.
/// Processes frames sequentially into a single staging texture inside `autoreleasepool` to keep peak
/// GPU RAM safe on 4 GB devices (iPhone 13).
final class TrouvailleRawFusionPipeline {
  let device: MTLDevice
  let commandQueue: MTLCommandQueue

  private let downPSO: MTLComputePipelineState
  private let alignPSO: MTLComputePipelineState
  private let mergePSO: MTLComputePipelineState
  private let highlightPSO: MTLComputePipelineState
  private let finalizePSO: MTLComputePipelineState
  private let gainMapPSO: MTLComputePipelineState
  private let dummyShiftTex: MTLTexture

  init?(device: MTLDevice, commandQueue: MTLCommandQueue) {
    guard device.readWriteTextureSupport != .tierNone else { return nil }
    self.device = device
    self.commandQueue = commandQueue

    guard let library = device.makeDefaultLibrary(),
          let fDown = library.makeFunction(name: "rawfusion_luma_down2x"),
          let fAlign = library.makeFunction(name: "rawfusion_align_tiles"),
          let fMerge = library.makeFunction(name: "rawfusion_merge_frame"),
          let fHi = library.makeFunction(name: "rawfusion_merge_highlight"),
          let fFinal = library.makeFunction(name: "rawfusion_finalize_sdr"),
          let fGain = library.makeFunction(name: "rawfusion_synth_gainmap"),
          let pDown = try? device.makeComputePipelineState(function: fDown),
          let pAlign = try? device.makeComputePipelineState(function: fAlign),
          let pMerge = try? device.makeComputePipelineState(function: fMerge),
          let pHi = try? device.makeComputePipelineState(function: fHi),
          let pFinal = try? device.makeComputePipelineState(function: fFinal),
          let pGain = try? device.makeComputePipelineState(function: fGain) else {
      return nil
    }

    self.downPSO = pDown
    self.alignPSO = pAlign
    self.mergePSO = pMerge
    self.highlightPSO = pHi
    self.finalizePSO = pFinal
    self.gainMapPSO = pGain

    let dDesc = MTLTextureDescriptor.texture2DDescriptor(
      pixelFormat: .rg16Float,
      width: 1,
      height: 1,
      mipmapped: false
    )
    dDesc.storageMode = .shared
    dDesc.usage = [.shaderRead]
    guard let dummy = device.makeTexture(descriptor: dDesc) else { return nil }
    var zeroShift: [UInt16] = [0, 0]
    dummy.replace(region: MTLRegionMake2D(0, 0, 1, 1), mipmapLevel: 0, withBytes: &zeroShift, bytesPerRow: 4)
    self.dummyShiftTex = dummy
  }

  private func dispatch(
    encoder: MTLComputeCommandEncoder,
    pso: MTLComputePipelineState,
    width: Int,
    height: Int
  ) {
    let w = max(1, pso.threadExecutionWidth)
    let h = max(1, pso.maxTotalThreadsPerThreadgroup / w)
    let tgSize = MTLSize(width: w, height: h, depth: 1)
    let groups = MTLSize(width: (width + w - 1) / w, height: (height + h - 1) / h, depth: 1)
    encoder.setComputePipelineState(pso)
    encoder.dispatchThreadgroups(groups, threadsPerThreadgroup: tgSize)
  }

  private func makePrivateTex(
    width: Int,
    height: Int,
    format: MTLPixelFormat,
    usage: MTLTextureUsage
  ) -> MTLTexture? {
    let desc = MTLTextureDescriptor.texture2DDescriptor(
      pixelFormat: format,
      width: max(1, width),
      height: max(1, height),
      mipmapped: false
    )
    desc.storageMode = .private
    desc.usage = usage
    return device.makeTexture(descriptor: desc)
  }

  private func linearP3ColorSpace() -> CGColorSpace {
    CGColorSpace(name: CGColorSpace.extendedLinearDisplayP3)
      ?? CGColorSpace(name: CGColorSpace.linearDisplayP3)
      ?? CGColorSpace(name: CGColorSpace.linearSRGB)
      ?? CGColorSpaceCreateDeviceRGB()
  }

  private static func decodeLinearRawFrame(
    data: Data,
    applyGeometry: (CIImage) -> CIImage
  ) -> CIImage? {
    guard let rawFilter = CIRAWFilter(imageData: data, identifierHint: "com.adobe.raw-image") else {
      return nil
    }
    rawFilter.boostAmount = 0.0
    rawFilter.sharpnessAmount = 0.0
    rawFilter.luminanceNoiseReductionAmount = 0.0
    rawFilter.colorNoiseReductionAmount = 0.45
    rawFilter.isLensCorrectionEnabled = true
    rawFilter.extendedDynamicRangeAmount = 1.0
    if rawFilter.isLocalToneMapSupported {
      rawFilter.localToneMapAmount = 0.0
    }
    guard let out = rawFilter.outputImage else { return nil }
    let geo = applyGeometry(out)
    return geo.transformed(by: CGAffineTransform(translationX: -geo.extent.minX, y: -geo.extent.minY))
  }

  private func encodeLumaPyramid(
    commandBuffer: MTLCommandBuffer,
    rgbSource: MTLTexture,
    l0: MTLTexture,
    l1: MTLTexture,
    l2: MTLTexture,
    evScale: Float = 1.0
  ) -> Bool {
    guard let enc = commandBuffer.makeComputeCommandEncoder() else { return false }
    var pRgb = RawFusionDownParams(p0: SIMD4<Float>(1.0, 1.0, evScale, 0.0))
    enc.setTexture(rgbSource, index: 0)
    enc.setTexture(l0, index: 1)
    enc.setBytes(&pRgb, length: MemoryLayout<RawFusionDownParams>.stride, index: 0)
    dispatch(encoder: enc, pso: downPSO, width: l0.width, height: l0.height)

    var pLuma = RawFusionDownParams(p0: SIMD4<Float>(0.0, 0.0, 0.0, 0.0))
    enc.setTexture(l0, index: 0)
    enc.setTexture(l1, index: 1)
    enc.setBytes(&pLuma, length: MemoryLayout<RawFusionDownParams>.stride, index: 0)
    dispatch(encoder: enc, pso: downPSO, width: l1.width, height: l1.height)

    enc.setTexture(l1, index: 0)
    enc.setTexture(l2, index: 1)
    enc.setBytes(&pLuma, length: MemoryLayout<RawFusionDownParams>.stride, index: 0)
    dispatch(encoder: enc, pso: downPSO, width: l2.width, height: l2.height)
    enc.endEncoding()
    return true
  }

  private func encodeAlignLevel(
    encoder: MTLComputeCommandEncoder,
    refLuma: MTLTexture,
    altLuma: MTLTexture,
    prevShift: MTLTexture?,
    outShift: MTLTexture,
    searchRadius: Float
  ) {
    var params = RawFusionAlignParams(
      p0: SIMD4<Float>(
        Float(refLuma.width),
        Float(refLuma.height),
        Float(outShift.width),
        Float(outShift.height)
      ),
      p1: SIMD4<Float>(prevShift != nil ? 1.0 : 0.0, searchRadius, 0.0, 0.0)
    )
    encoder.setTexture(refLuma, index: 0)
    encoder.setTexture(altLuma, index: 1)
    encoder.setTexture(prevShift ?? dummyShiftTex, index: 2)
    encoder.setTexture(outShift, index: 3)
    encoder.setBytes(&params, length: MemoryLayout<RawFusionAlignParams>.stride, index: 0)
    dispatch(encoder: encoder, pso: alignPSO, width: outShift.width, height: outShift.height)
  }

  /// Aligns and fuses a bracketed Bayer RAW burst in linear Display P3 half-float, then produces
  /// an AgX tone-mapped Display P3 SDR `CIImage` and quarter-res smooth HDR Gain Map `CIImage`.
  func fuseAndToneMap(
    rawFrames: inout [(data: Data, evOffset: Float)],
    applyGeometry: (CIImage) -> CIImage,
    metalCIContext: CIContext,
    p3Space: CGColorSpace
  ) -> (sdrImage: CIImage, gainMap: CIImage?, referenceIndex: Int)? {
    guard rawFrames.count >= 2 else { return nil }

    // Reference frame is the first 0 EV exposure (or least-offset frame if all are bracketed)
    let refIndex = rawFrames.indices.min { abs(rawFrames[$0].evOffset) < abs(rawFrames[$1].evOffset) } ?? 0
    let refEv = rawFrames[refIndex].evOffset
    let frameMetaList: [(idx: Int, evOffset: Float)] = rawFrames.indices.map { ($0, rawFrames[$0].evOffset) }
    let linearSpace = linearP3ColorSpace()

    var outW = 0
    var outH = 0
    var accumTexOpt: MTLTexture?
    var refL0Opt: MTLTexture?
    var refL1Opt: MTLTexture?
    var refL2Opt: MTLTexture?

    // Phase 1: Decode ONLY reference frame, flush CoreImage caches immediately, then build luma pyramid
    let refDecodeOk: Bool = autoreleasepool {
      let refData = rawFrames[refIndex].data
      guard !refData.isEmpty,
            let refCI = Self.decodeLinearRawFrame(data: refData, applyGeometry: applyGeometry) else {
        return false
      }
      outW = Int(round(refCI.extent.width))
      outH = Int(round(refCI.extent.height))
      guard outW >= 64, outH >= 64,
            let accTex = makePrivateTex(width: outW, height: outH, format: .rgba16Float, usage: [.shaderRead, .shaderWrite, .renderTarget]),
            let decodeCB = commandQueue.makeCommandBuffer() else {
        return false
      }

      let bounds = CGRect(x: 0, y: 0, width: outW, height: outH)
      metalCIContext.render(refCI, to: accTex, commandBuffer: decodeCB, bounds: bounds, colorSpace: linearSpace)
      decodeCB.commit()
      decodeCB.waitUntilCompleted()
      metalCIContext.clearCaches()
      rawFrames[refIndex].data = Data()
      guard decodeCB.error == nil else { return false }
      accumTexOpt = accTex
      return true
    }

    guard refDecodeOk, let accForPyr = accumTexOpt else {
      metalCIContext.clearCaches()
      return nil
    }

    let l0W = max(32, outW / 2)
    let l0H = max(32, outH / 2)
    let l1W = max(16, l0W / 2)
    let l1H = max(16, l0H / 2)
    let l2W = max(8, l1W / 2)
    let l2H = max(8, l1H / 2)

    guard let rL0 = makePrivateTex(width: l0W, height: l0H, format: .r16Float, usage: [.shaderRead, .shaderWrite]),
          let rL1 = makePrivateTex(width: l1W, height: l1H, format: .r16Float, usage: [.shaderRead, .shaderWrite]),
          let rL2 = makePrivateTex(width: l2W, height: l2H, format: .r16Float, usage: [.shaderRead, .shaderWrite]),
          let pyrCB = commandQueue.makeCommandBuffer(),
          encodeLumaPyramid(commandBuffer: pyrCB, rgbSource: accForPyr, l0: rL0, l1: rL1, l2: rL2) else {
      return nil
    }
    pyrCB.commit()
    pyrCB.waitUntilCompleted()
    guard pyrCB.error == nil else { return nil }
    refL0Opt = rL0
    refL1Opt = rL1
    refL2Opt = rL2

    // Allocate single reusable stagingTex AFTER reference CIRAWFilter intermediates & caches are completely cleared.
    var stagingTexOpt = makePrivateTex(width: outW, height: outH, format: .rgba16Float, usage: [.shaderRead, .shaderWrite, .renderTarget])
    guard stagingTexOpt != nil else {
      return nil
    }

    let bounds = CGRect(x: 0, y: 0, width: outW, height: outH)

    // Phase 2: Stream each alternate RAW frame sequentially (Decode -> wait -> clearCaches -> free Data -> Metal Align/Merge)
    do {
      guard let accumTex = accumTexOpt,
            let stagingTex = stagingTexOpt,
            let refL0 = refL0Opt,
            let refL1 = refL1Opt,
            let refL2 = refL2Opt else {
        return nil
      }
      let tileW0 = max(1, (refL0.width + 15) / 16)
      let tileH0 = max(1, (refL0.height + 15) / 16)
      let tileW1 = max(1, (refL1.width + 15) / 16)
      let tileH1 = max(1, (refL1.height + 15) / 16)
      let tileW2 = max(1, (refL2.width + 15) / 16)
      let tileH2 = max(1, (refL2.height + 15) / 16)

      guard let altL0 = makePrivateTex(width: refL0.width, height: refL0.height, format: .r16Float, usage: [.shaderRead, .shaderWrite]),
            let altL1 = makePrivateTex(width: refL1.width, height: refL1.height, format: .r16Float, usage: [.shaderRead, .shaderWrite]),
            let altL2 = makePrivateTex(width: refL2.width, height: refL2.height, format: .r16Float, usage: [.shaderRead, .shaderWrite]),
            let shiftL0 = makePrivateTex(width: tileW0, height: tileH0, format: .rg16Float, usage: [.shaderRead, .shaderWrite]),
            let shiftL1 = makePrivateTex(width: tileW1, height: tileH1, format: .rg16Float, usage: [.shaderRead, .shaderWrite]),
            let shiftL2 = makePrivateTex(width: tileW2, height: tileH2, format: .rg16Float, usage: [.shaderRead, .shaderWrite]) else {
        return nil
      }

      // Process 0 EV denoising frames before any underexposed highlight bracket frame
      let otherIndices = frameMetaList
        .filter { $0.idx != refIndex }
        .sorted { abs($0.evOffset - refEv) < abs($1.evOffset - refEv) }
        .map { $0.idx }

      for idx in otherIndices {
        let relEv = frameMetaList[idx].evOffset - refEv
        let evScale = powf(2.0, -relEv)
        let isHighlightBracket = relEv < -0.5

        let decodedOk: Bool = autoreleasepool {
          let frameData = rawFrames[idx].data
          guard !frameData.isEmpty,
                let altCI = Self.decodeLinearRawFrame(data: frameData, applyGeometry: applyGeometry),
                Int(round(altCI.extent.width)) == outW,
                Int(round(altCI.extent.height)) == outH,
                let decodeCB = commandQueue.makeCommandBuffer() else {
            rawFrames[idx].data = Data()
            return false
          }
          metalCIContext.render(altCI, to: stagingTex, commandBuffer: decodeCB, bounds: bounds, colorSpace: linearSpace)
          decodeCB.commit()
          decodeCB.waitUntilCompleted()
          metalCIContext.clearCaches()
          rawFrames[idx].data = Data()
          return decodeCB.error == nil
        }

        guard decodedOk, let mergeCB = commandQueue.makeCommandBuffer() else {
          continue
        }

        guard encodeLumaPyramid(commandBuffer: mergeCB, rgbSource: stagingTex, l0: altL0, l1: altL1, l2: altL2, evScale: evScale),
              let encAlign = mergeCB.makeComputeCommandEncoder() else {
          continue
        }

        encodeAlignLevel(encoder: encAlign, refLuma: refL2, altLuma: altL2, prevShift: nil, outShift: shiftL2, searchRadius: 4.0)
        encodeAlignLevel(encoder: encAlign, refLuma: refL1, altLuma: altL1, prevShift: shiftL2, outShift: shiftL1, searchRadius: 4.0)
        encodeAlignLevel(encoder: encAlign, refLuma: refL0, altLuma: altL0, prevShift: shiftL1, outShift: shiftL0, searchRadius: 4.0)
        encAlign.endEncoding()

        guard let encMerge = mergeCB.makeComputeCommandEncoder() else { continue }
        var mergeParams = RawFusionMergeParams(
          p0: SIMD4<Float>(Float(outW), Float(outH), Float(tileW0), Float(tileH0)),
          p1: SIMD4<Float>(evScale, 0.042, isHighlightBracket ? 0.92 : 1.0, 0.0)
        )
        encMerge.setTexture(stagingTex, index: 0)
        encMerge.setTexture(shiftL0, index: 1)
        encMerge.setTexture(accumTex, index: 2)
        encMerge.setBytes(&mergeParams, length: MemoryLayout<RawFusionMergeParams>.stride, index: 0)
        dispatch(
          encoder: encMerge,
          pso: isHighlightBracket ? highlightPSO : mergePSO,
          width: outW,
          height: outH
        )
        encMerge.endEncoding()

        mergeCB.commit()
        mergeCB.waitUntilCompleted()
      }
    }

    // Release alignment pyramid textures BEFORE allocating gainTex / finalization pass.
    refL0Opt = nil
    refL1Opt = nil
    refL2Opt = nil

    let gainW = max(16, outW / 4)
    let gainH = max(16, outH / 4)
    var gainTexOpt = makePrivateTex(width: gainW, height: gainH, format: .rgba16Float, usage: [.shaderRead, .shaderWrite])

    let finalizeOk: Bool = {
      guard let accumTex = accumTexOpt,
            let stagingTex = stagingTexOpt,
            let gainTex = gainTexOpt,
            let finalCB = commandQueue.makeCommandBuffer(),
            let encFinal = finalCB.makeComputeCommandEncoder() else {
        return false
      }

      var finalParams = RawFusionFinalizeParams(
        p0: SIMD4<Float>(Float(outW), Float(outH), Float(gainW), Float(gainH)),
        p1: SIMD4<Float>(0.00075, 0.55, 0.74, 2.0)
      )
      encFinal.setTexture(accumTex, index: 0)
      encFinal.setTexture(stagingTex, index: 1)
      encFinal.setBytes(&finalParams, length: MemoryLayout<RawFusionFinalizeParams>.stride, index: 0)
      dispatch(encoder: encFinal, pso: finalizePSO, width: outW, height: outH)

      var gainParams = RawFusionFinalizeParams(
        p0: SIMD4<Float>(Float(outW), Float(outH), Float(gainW), Float(gainH)),
        p1: SIMD4<Float>(1.0, 0.0, 0.74, 2.0) // p1.x = 1.0 -> normalize accumTex by alpha weight
      )
      encFinal.setTexture(accumTex, index: 0)
      encFinal.setTexture(stagingTex, index: 1)
      encFinal.setTexture(gainTex, index: 2)
      encFinal.setBytes(&gainParams, length: MemoryLayout<RawFusionFinalizeParams>.stride, index: 0)
      dispatch(encoder: encFinal, pso: gainMapPSO, width: gainW, height: gainH)
      encFinal.endEncoding()

      finalCB.commit()
      finalCB.waitUntilCompleted()
      return finalCB.error == nil
    }()

    // Drop ~98 MB GPU accumulator BEFORE allocating CPU-backed CGImage
    accumTexOpt = nil
    guard finalizeOk else {
      stagingTexOpt = nil
      gainTexOpt = nil
      metalCIContext.clearCaches()
      return nil
    }

    // Materialize to backed CGImages so each private Metal texture releases immediately after readout
    let sdrCGOpt: CGImage? = autoreleasepool {
      guard let sTex = stagingTexOpt,
            let sdrMtlCI = CIImage(mtlTexture: sTex, options: [.colorSpace: p3Space]) else {
        return nil
      }
      return metalCIContext.createCGImage(
        sdrMtlCI.cropped(to: bounds),
        from: bounds,
        format: .RGBA16,
        colorSpace: p3Space
      )
    }
    stagingTexOpt = nil
    metalCIContext.clearCaches()

    guard let sdrCG = sdrCGOpt else {
      gainTexOpt = nil
      return nil
    }

    let gainBounds = CGRect(x: 0, y: 0, width: gainW, height: gainH)
    let graySpace = CGColorSpaceCreateDeviceGray()
    let gainCI: CIImage? = autoreleasepool {
      guard let gTex = gainTexOpt,
            let gmMtlCI = CIImage(mtlTexture: gTex, options: [.colorSpace: p3Space]) else {
        return nil
      }
      let croppedGm = gmMtlCI.cropped(to: gainBounds)
      if let gmCG = metalCIContext.createCGImage(croppedGm, from: gainBounds, format: .L8, colorSpace: graySpace)
        ?? metalCIContext.createCGImage(croppedGm, from: gainBounds, format: .RGBA8, colorSpace: p3Space) {
        return CIImage(cgImage: gmCG)
      }
      return nil
    }
    gainTexOpt = nil
    metalCIContext.clearCaches()

    return (CIImage(cgImage: sdrCG), gainCI, refIndex)
  }

  /// Synthesizes a quarter-res smooth Apple/ISO HDR Gain Map from a single-frame linear HDR RAW decode
  /// compared against its tone-mapped SDR Display P3 image.
  func synthesizeGainMap(
    fromLinearHDR linearHDR: CIImage,
    sdrImage: CIImage,
    metalCIContext: CIContext,
    p3Space: CGColorSpace
  ) -> CIImage? {
    let outW = Int(round(sdrImage.extent.width))
    let outH = Int(round(sdrImage.extent.height))
    guard outW >= 64, outH >= 64 else { return nil }

    let gainW = max(16, outW / 4)
    let gainH = max(16, outH / 4)
    let gainBounds = CGRect(x: 0, y: 0, width: gainW, height: gainH)
    let linearSpace = linearP3ColorSpace()

    let normHdr = linearHDR.transformed(by: CGAffineTransform(translationX: -linearHDR.extent.minX, y: -linearHDR.extent.minY))
    let normSdr = sdrImage.transformed(by: CGAffineTransform(translationX: -sdrImage.extent.minX, y: -sdrImage.extent.minY))
    guard normHdr.extent.width > 1, normHdr.extent.height > 1, normSdr.extent.width > 1, normSdr.extent.height > 1 else {
      return nil
    }
    let scaledHdr = normHdr.transformed(by: CGAffineTransform(
      scaleX: CGFloat(gainW) / normHdr.extent.width,
      y: CGFloat(gainH) / normHdr.extent.height
    ))
    let scaledSdr = normSdr.transformed(by: CGAffineTransform(
      scaleX: CGFloat(gainW) / normSdr.extent.width,
      y: CGFloat(gainH) / normSdr.extent.height
    ))

    guard let hdrQTex = makePrivateTex(width: gainW, height: gainH, format: .rgba16Float, usage: [.shaderRead, .shaderWrite, .renderTarget]),
          let sdrQTex = makePrivateTex(width: gainW, height: gainH, format: .rgba16Float, usage: [.shaderRead, .shaderWrite, .renderTarget]),
          let gainTex = makePrivateTex(width: gainW, height: gainH, format: .rgba16Float, usage: [.shaderRead, .shaderWrite]),
          let cb = commandQueue.makeCommandBuffer() else {
      return nil
    }

    metalCIContext.render(scaledHdr, to: hdrQTex, commandBuffer: cb, bounds: gainBounds, colorSpace: linearSpace)
    metalCIContext.render(scaledSdr, to: sdrQTex, commandBuffer: cb, bounds: gainBounds, colorSpace: p3Space)

    guard let enc = cb.makeComputeCommandEncoder() else { return nil }
    var gainParams = RawFusionFinalizeParams(
      p0: SIMD4<Float>(Float(gainW), Float(gainH), Float(gainW), Float(gainH)),
      p1: SIMD4<Float>(0.0, 0.0, 0.74, 2.0) // p1.x = 0.0 -> direct linear HDR (no alpha divide)
    )
    enc.setTexture(hdrQTex, index: 0)
    enc.setTexture(sdrQTex, index: 1)
    enc.setTexture(gainTex, index: 2)
    enc.setBytes(&gainParams, length: MemoryLayout<RawFusionFinalizeParams>.stride, index: 0)
    dispatch(encoder: enc, pso: gainMapPSO, width: gainW, height: gainH)
    enc.endEncoding()

    cb.commit()
    cb.waitUntilCompleted()
    defer { metalCIContext.clearCaches() }
    guard cb.error == nil else { return nil }

    let graySpace = CGColorSpaceCreateDeviceGray()
    guard let gmMtlCI = CIImage(mtlTexture: gainTex, options: [.colorSpace: p3Space]) else {
      return nil
    }
    let croppedGm = gmMtlCI.cropped(to: gainBounds)
    guard let gmCG = metalCIContext.createCGImage(croppedGm, from: gainBounds, format: .L8, colorSpace: graySpace)
      ?? metalCIContext.createCGImage(croppedGm, from: gainBounds, format: .RGBA8, colorSpace: p3Space) else {
      return nil
    }
    return CIImage(cgImage: gmCG)
  }
}
