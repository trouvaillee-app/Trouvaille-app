import AVFoundation
import CoreImage
import CoreMedia
import CoreVideo
import Foundation
import Metal
import simd

/// Grades Live Photo companion `.mov` files through `TrouvailleMetalFilmPipeline`
/// while preserving `com.apple.quicktime.content.identifier` and `still-image-time`
/// metadata required for native Apple Photos Live Photo pairing.
final class TrouvailleLivePhotoPipeline {
  static func gradeCompanionMovie(
    sourceURL: URL,
    outputURL: URL,
    assetIdentifier: String,
    pipeline: TrouvailleMetalFilmPipeline,
    lutTexture: MTLTexture?,
    lutSize: Int,
    vignette: Float,
    halation: Float,
    bloom: Float,
    grain: Float,
    preGrainSoften: Float,
    organicClarity: Float,
    wideColor: Bool,
    crop: CGRect?,
    rotationDeg: Int,
    mirror: Bool
  ) -> URL? {
    let asset = AVURLAsset(url: sourceURL)
    guard let srcVideo = asset.tracks(withMediaType: .video).first else { return nil }
    defer {
      pipeline.flushTextureCache()
      pipeline.releaseIntermediatePool()
    }

    let reader: AVAssetReader
    do {
      reader = try AVAssetReader(asset: asset)
    } catch {
      return nil
    }

    let videoReadOut = AVAssetReaderTrackOutput(
      track: srcVideo,
      outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    )
    videoReadOut.alwaysCopiesSampleData = false
    guard reader.canAdd(videoReadOut) else { return nil }
    reader.add(videoReadOut)

    let srcAudio = asset.tracks(withMediaType: .audio).first
    var audioReadOut: AVAssetReaderTrackOutput?
    if let aTrack = srcAudio {
      let aOut = AVAssetReaderTrackOutput(track: aTrack, outputSettings: nil)
      if reader.canAdd(aOut) {
        reader.add(aOut)
        audioReadOut = aOut
      }
    }

    let srcMeta = asset.tracks(withMediaType: .metadata).first
    var metaReadOut: AVAssetReaderTrackOutput?
    if let mTrack = srcMeta {
      let mOut = AVAssetReaderTrackOutput(track: mTrack, outputSettings: nil)
      if reader.canAdd(mOut) {
        reader.add(mOut)
        metaReadOut = mOut
      }
    }

    if FileManager.default.fileExists(atPath: outputURL.path) {
      try? FileManager.default.removeItem(at: outputURL)
    }
    let writer: AVAssetWriter
    do {
      writer = try AVAssetWriter(outputURL: outputURL, fileType: .mov)
    } catch {
      return nil
    }

    let idItem = AVMutableMetadataItem()
    idItem.keySpace = .quickTimeMetadata
    idItem.key = "com.apple.quicktime.content.identifier" as NSString
    idItem.dataType = kCMMetadataBaseDataType_UTF8 as String
    idItem.value = assetIdentifier as NSString
    writer.metadata = [idItem]

    let prefTransform = srcVideo.preferredTransform
    let oriented = srcVideo.naturalSize.applying(prefTransform)
    let dispW = max(2.0, abs(oriented.width))
    let dispH = max(2.0, abs(oriented.height))
    let normRot = ((rotationDeg % 360) + 360) % 360
    let rotSwaps = (normRot == 90 || normRot == 270)
    let postRotW = rotSwaps ? dispH : dispW
    let postRotH = rotSwaps ? dispW : dispH

    let effCrop = crop.flatMap { c -> CGRect? in
      (c.width > 0.001 && c.height > 0.001) ? c : nil
    }
    let croppedW = postRotW * (effCrop?.width ?? 1.0)
    let croppedH = postRotH * (effCrop?.height ?? 1.0)
    let maxEdge = max(croppedW, croppedH)
    let scale = maxEdge > 1440.0 ? (1440.0 / maxEdge) : 1.0
    let outW = max(2, (Int(round(croppedW * scale)) / 2) * 2)
    let outH = max(2, (Int(round(croppedH * scale)) / 2) * 2)

    let fps = max(15, Int(round(srcVideo.nominalFrameRate > 0 ? srcVideo.nominalFrameRate : 30)))
    let vSettings: [String: Any] = [
      AVVideoCodecKey: AVVideoCodecType.hevc,
      AVVideoWidthKey: outW,
      AVVideoHeightKey: outH,
      AVVideoCompressionPropertiesKey: [
        AVVideoAverageBitRateKey: 12_000_000,
        AVVideoExpectedSourceFrameRateKey: fps,
        AVVideoMaxKeyFrameIntervalKey: fps,
      ],
      AVVideoColorPropertiesKey: [
        AVVideoColorPrimariesKey: AVVideoColorPrimaries_P3_D65,
        AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
        AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
      ],
    ]
    let vInput: AVAssetWriterInput
    if writer.canApply(outputSettings: vSettings, forMediaType: .video) {
      vInput = AVAssetWriterInput(mediaType: .video, outputSettings: vSettings)
    } else {
      let h264: [String: Any] = [
        AVVideoCodecKey: AVVideoCodecType.h264,
        AVVideoWidthKey: outW,
        AVVideoHeightKey: outH,
        AVVideoCompressionPropertiesKey: [
          AVVideoAverageBitRateKey: 12_000_000,
          AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
        ],
      ]
      vInput = AVAssetWriterInput(mediaType: .video, outputSettings: h264)
    }
    vInput.expectsMediaDataInRealTime = false
    guard writer.canAdd(vInput) else { return nil }
    writer.add(vInput)

    let adaptor = AVAssetWriterInputPixelBufferAdaptor(
      assetWriterInput: vInput,
      sourcePixelBufferAttributes: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey as String: outW,
        kCVPixelBufferHeightKey as String: outH,
        kCVPixelBufferMetalCompatibilityKey as String: true,
      ]
    )

    var audioInput: AVAssetWriterInput?
    if audioReadOut != nil {
      let aIn = AVAssetWriterInput(mediaType: .audio, outputSettings: nil)
      aIn.expectsMediaDataInRealTime = false
      if writer.canAdd(aIn) {
        writer.add(aIn)
        audioInput = aIn
      } else {
        audioReadOut = nil
      }
    }

    var metaAdaptor: AVAssetWriterInputMetadataAdaptor?
    let spec: [String: Any] = [
      kCMMetadataFormatDescriptionMetadataSpecificationKey_Identifier as String: "mdta/com.apple.quicktime.still-image-time",
      kCMMetadataFormatDescriptionMetadataSpecificationKey_DataType as String: kCMMetadataBaseDataType_SInt8 as String,
    ]
    var metaDesc: CMMetadataFormatDescription?
    if CMMetadataFormatDescriptionCreateWithMetadataSpecifications(
      allocator: kCFAllocatorDefault,
      metadataType: kCMMetadataFormatType_Boxed,
      metadataSpecifications: [spec] as CFArray,
      formatDescriptionOut: &metaDesc
    ) == noErr, let fmtDesc = metaDesc {
      let mIn = AVAssetWriterInput(mediaType: .metadata, outputSettings: nil, sourceFormatHint: fmtDesc)
      mIn.expectsMediaDataInRealTime = false
      if writer.canAdd(mIn) {
        writer.add(mIn)
        metaAdaptor = AVAssetWriterInputMetadataAdaptor(assetWriterInput: mIn)
      }
    }

    guard reader.startReading(), writer.startWriting() else {
      reader.cancelReading()
      writer.cancelWriting()
      try? FileManager.default.removeItem(at: outputURL)
      return nil
    }

    let ciContext = CIContext(mtlDevice: pipeline.device, options: [.cacheIntermediates: false])
    let p3Space = CGColorSpace(name: CGColorSpace.displayP3)
      ?? CGColorSpace(name: CGColorSpace.sRGB)
      ?? CGColorSpaceCreateDeviceRGB()

    var stagePool: CVPixelBufferPool?
    let needsGeoTransform = abs(prefTransform.b) > 0.01 || abs(prefTransform.c) > 0.01
      || prefTransform.a < 0 || prefTransform.d < 0 || normRot != 0 || mirror || effCrop != nil
    if needsGeoTransform {
      let attrs: [String: Any] = [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey as String: outW,
        kCVPixelBufferHeightKey as String: outH,
        kCVPixelBufferMetalCompatibilityKey as String: true,
      ]
      CVPixelBufferPoolCreate(kCFAllocatorDefault, nil, attrs as CFDictionary, &stagePool)
    }

    let ciOrient = CGAffineTransform(
      a: prefTransform.a, b: -prefTransform.b,
      c: -prefTransform.c, d: prefTransform.d,
      tx: 0, ty: 0
    )

    var firstPTS = CMTime.zero
    let firstVideoSample = videoReadOut.copyNextSampleBuffer()
    if let first = firstVideoSample {
      let pts = CMSampleBufferGetPresentationTimeStamp(first)
      if pts.isValid { firstPTS = pts }
    }
    writer.startSession(atSourceTime: firstPTS)

    // Determine exact still-image-time timestamp from companion metadata track or asset midpoint.
    var stillTime = CMTimeAdd(firstPTS, CMTimeMultiplyByFloat64(asset.duration, multiplier: 0.5))
    if let mOut = metaReadOut {
      while let mSample = mOut.copyNextSampleBuffer() {
        let pts = CMSampleBufferGetPresentationTimeStamp(mSample)
        if pts.isValid {
          stillTime = pts
          break
        }
      }
    }
    if let mAdaptor = metaAdaptor {
      let stillItem = AVMutableMetadataItem()
      stillItem.keySpace = .quickTimeMetadata
      stillItem.key = "com.apple.quicktime.still-image-time" as NSString
      stillItem.dataType = kCMMetadataBaseDataType_SInt8 as String
      stillItem.value = NSNumber(value: Int8(0))
      let group = AVTimedMetadataGroup(
        items: [stillItem],
        timeRange: CMTimeRange(start: stillTime, duration: CMTime(value: 1, timescale: 600))
      )
      mAdaptor.append(group)
      mAdaptor.assetWriterInput.markAsFinished()
    }

    let shortEdge = max(1.0, min(Float(outW), Float(outH)))
    let blurRadiusPx = max(1.2, (shortEdge / 1080.0) * 3.2)

    let pumpGroup = DispatchGroup()
    let videoPumpQueue = DispatchQueue(label: "com.syntheticae.trouvaille.livephoto.video", qos: .userInitiated)
    let audioPumpQueue = DispatchQueue(label: "com.syntheticae.trouvaille.livephoto.audio", qos: .userInitiated)
    let pumpLock = NSLock()
    var videoFinished = false
    let hasAudioPump = (audioReadOut != nil && audioInput != nil)
    var audioFinished = !hasAudioPump
    var frameIndex: Int64 = 0
    var pendingFirst = firstVideoSample

    let finishVideo = {
      pumpLock.lock()
      let shouldLeave = !videoFinished
      videoFinished = true
      pumpLock.unlock()
      if shouldLeave {
        if writer.status == .writing { vInput.markAsFinished() }
        pumpGroup.leave()
      }
    }
    let finishAudio = {
      pumpLock.lock()
      let shouldLeave = !audioFinished
      audioFinished = true
      pumpLock.unlock()
      if shouldLeave {
        if writer.status == .writing { audioInput?.markAsFinished() }
        pumpGroup.leave()
      }
    }

    pumpGroup.enter()
    if hasAudioPump { pumpGroup.enter() }

    vInput.requestMediaDataWhenReady(on: videoPumpQueue) {
      pumpLock.lock()
      let done = videoFinished
      pumpLock.unlock()
      if done { return }
      while vInput.isReadyForMoreMediaData {
        if writer.status != .writing {
          reader.cancelReading()
          finishVideo()
          finishAudio()
          return
        }
        let sampleOpt: CMSampleBuffer?
        if let f = pendingFirst {
          sampleOpt = f
          pendingFirst = nil
        } else {
          sampleOpt = videoReadOut.copyNextSampleBuffer()
        }
        guard let sample = sampleOpt else {
          finishVideo()
          return
        }
        autoreleasepool {
          guard let rawPB = CMSampleBufferGetImageBuffer(sample),
                let dstPool = adaptor.pixelBufferPool else { return }
          let pts = CMSampleBufferGetPresentationTimeStamp(sample)
          var outPBOpt: CVPixelBuffer?
          guard CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, dstPool, &outPBOpt) == kCVReturnSuccess,
                let outPB = outPBOpt else { return }

          var srcPB = rawPB
          if needsGeoTransform, let sPool = stagePool {
            var stagedOpt: CVPixelBuffer?
            if CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, sPool, &stagedOpt) == kCVReturnSuccess,
               let staged = stagedOpt {
              var ci = CIImage(cvPixelBuffer: rawPB).transformed(by: ciOrient)
              ci = ci.transformed(by: CGAffineTransform(translationX: -ci.extent.minX, y: -ci.extent.minY))
              if normRot != 0 {
                ci = ci.transformed(by: trouvailleVideoRotationTransform(degrees: normRot))
                ci = ci.transformed(by: CGAffineTransform(translationX: -ci.extent.minX, y: -ci.extent.minY))
              }
              if mirror {
                let mw = ci.extent.width
                ci = ci.transformed(by: CGAffineTransform(scaleX: -1, y: 1).translatedBy(x: -mw, y: 0))
              }
              if let c = effCrop {
                let r = CGRect(
                  x: ci.extent.minX + c.origin.x * ci.extent.width,
                  y: ci.extent.minY + (1.0 - c.origin.y - c.size.height) * ci.extent.height,
                  width: c.size.width * ci.extent.width,
                  height: c.size.height * ci.extent.height
                )
                ci = ci.cropped(to: r)
                ci = ci.transformed(by: CGAffineTransform(translationX: -ci.extent.minX, y: -ci.extent.minY))
              }
              let sx = CGFloat(outW) / max(1, ci.extent.width)
              let sy = CGFloat(outH) / max(1, ci.extent.height)
              ci = ci.transformed(by: CGAffineTransform(scaleX: sx, y: sy))
              ciContext.render(ci, to: staged, bounds: CGRect(x: 0, y: 0, width: outW, height: outH), colorSpace: p3Space)
              srcPB = staged
            }
          }

          guard let dstWrap = pipeline.makeZeroCopyTexture(from: outPB, pixelFormat: .bgra8Unorm),
                let cb = pipeline.commandQueue.makeCommandBuffer() else { return }
          let uniforms = TrouvailleFilmUniforms(
            srcSize: SIMD2<Float>(Float(CVPixelBufferGetWidth(srcPB)), Float(CVPixelBufferGetHeight(srcPB))),
            dstSize: SIMD2<Float>(Float(outW), Float(outH)),
            cropTransform: TrouvailleMetalFilmPipeline.computeAspectFillCropTransform(
              srcW: Float(CVPixelBufferGetWidth(srcPB)),
              srcH: Float(CVPixelBufferGetHeight(srcPB)),
              dstW: Float(outW),
              dstH: Float(outH),
              residualZoom: 1.0
            ),
            effectsA: SIMD4<Float>(vignette, halation, bloom, grain),
            effectsB: SIMD4<Float>(preGrainSoften, 0.0, 0.18, 0.0),
            motionAndFlags: SIMD4<Float>(0.0, 0.0, 0.0, lutTexture != nil ? 1.0 : 0.0),
            extra: SIMD4<Float>(Float(frameIndex % 4096), Float(lutSize), blurRadiusPx, 0.0),
            smartLight: SIMD4<Float>(0.0, 0.0, 0.0, lutTexture != nil ? organicClarity : 0.0),
            finishB: SIMD4<Float>(0.0, 1.0, 0.0, wideColor ? 1.0 : 0.0),
            tonePad: .zero
          )
          if pipeline.encode(
            sourcePixelBuffer: srcPB,
            destinationTexture: dstWrap.texture,
            lutTexture: lutTexture,
            uniforms: uniforms,
            commandBuffer: cb,
            sourcePixelFormat: .bgra8Unorm
          ) {
            let keepDst = dstWrap.cvTexture
            cb.addCompletedHandler { _ in _ = keepDst }
            cb.commit()
            cb.waitUntilCompleted()
            trouvailleAttachDisplayP3ColorMetadata(to: outPB)
            adaptor.append(outPB, withPresentationTime: pts)
            frameIndex += 1
          }
        }
      }
    }

    if hasAudioPump, let aOut = audioReadOut, let aIn = audioInput {
      aIn.requestMediaDataWhenReady(on: audioPumpQueue) {
        pumpLock.lock()
        let done = audioFinished
        pumpLock.unlock()
        if done { return }
        while aIn.isReadyForMoreMediaData {
          if writer.status != .writing {
            finishAudio()
            return
          }
          guard let aSample = aOut.copyNextSampleBuffer() else {
            finishAudio()
            return
          }
          if !aIn.append(aSample) {
            finishAudio()
            return
          }
        }
      }
    }

    pumpGroup.wait()

    let sem = DispatchSemaphore(value: 0)
    writer.finishWriting { sem.signal() }
    sem.wait()

    if writer.status == .completed && FileManager.default.fileExists(atPath: outputURL.path) {
      return outputURL
    }
    try? FileManager.default.removeItem(at: outputURL)
    return nil
  }
}
