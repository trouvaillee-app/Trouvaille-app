import AVFoundation
import AVKit
import Capacitor
import CoreHaptics
import CoreImage
import CoreMedia
import CoreMotion
import CoreVideo
import Foundation
import ImageIO
import Metal
import MetalKit
import os
import Photos
import PhotosUI
import Security
import StoreKit
import simd
import UIKit
import UniformTypeIdentifiers
import VideoToolbox
import Vision
import WebKit

@inline(__always)
private func trouvailleHalfToFloat(_ h: UInt16) -> Float {
  let sign = UInt32(h & 0x8000) << 16
  let exp = UInt32(h >> 10) & 0x1F
  let mant = UInt32(h & 0x03FF)
  if exp == 0 {
    if mant == 0 { return Float(bitPattern: sign) }
    return (sign != 0 ? -1.0 : 1.0) * Float(mant) * (1.0 / 16777216.0)
  }
  if exp == 31 {
    return Float(bitPattern: sign | 0x7F800000 | (mant << 13))
  }
  return Float(bitPattern: sign | ((exp + 112) << 23) | (mant << 13))
}

// MARK: - Metal Preview Layer View

final class MetalPreviewView: UIView {
  override class var layerClass: AnyClass { CAMetalLayer.self }
  var metalLayer: CAMetalLayer { layer as! CAMetalLayer }
}

// MARK: - Unified Metal Film Pipeline (Shared by Live 60fps Viewfinder, Recording & Single-Pass Export)

struct TrouvailleFilmUniforms {
  var srcSize: SIMD2<Float>
  var dstSize: SIMD2<Float>
  var cropTransform: SIMD4<Float>   // xy = uv scale, zw = uv offset
  var effectsA: SIMD4<Float>        // x = vignette, y = halation, z = bloom, w = grain
  var effectsB: SIMD4<Float>        // x = preGrainSoften, y = focusPeaking, z = focusPeakingThreshold, w = shutterFlickerEv
  var motionAndFlags: SIMD4<Float>  // x = weaveX, y = weaveY, z = mirror (0/1), w = hasLut (0/1)
  var extra: SIMD4<Float>           // x = frameSeed, y = lutSize, z = blurRadiusPx, w = ccdMode (0/1)
  var smartLight: SIMD4<Float>      // x = smartEv, y = smartShadow, z = smartHighlight, w = organicClarity (still export)
  var finishB: SIMD4<Float>         // x = userSharpenDetail (0..0.5), y = grainSizeRatio (1 = stock default), zw = reserved
  var tonePad: SIMD4<Float>         // x = tone (-100..100), y = warmth (-100..100), z = palette (-50..50), w = reserved
}

// MARK: - Zero-Alloc Smart Scene-Aware Low-Light Analyzer (5 Hz Sample + Smooth EMA)

private final class TrouvailleSmartLightAnalyzer {
  private static let gridW = 48
  private static let gridH = 64
  private static let histBins = 512
  private static let analyzeEveryFrames: UInt64 = 12

  private let srgbToLinLUT: [Float]
  private let binToLinLUT: [Float]
  private let subjectWeights: [Float]
  private let subjectWeightsInt: [Int]
  private let subjectWeightSum: Float
  private let subjectWeightIntTotal: Int

  private var globalHist: [Int]
  private var subjHist: [Int]
  private var frameCounter: UInt64 = 0
  private var targetEv: Float = 0.0
  private var targetShadow: Float = 0.0
  private var targetHighlight: Float = 0.0
  private var emaEv: Float = 0.0
  private var emaShadow: Float = 0.0
  private var emaHighlight: Float = 0.0
  private var lastStepTime: CFTimeInterval = 0

  private let outputLock = NSLock()
  private var latestUniform = SIMD4<Float>.zero
  private var lastP50: Float = 0.18
  private var lastP99: Float = 0.85
  private var lastClipRatio: Float = 0.0

  init() {
    var sLut = [Float](repeating: 0, count: 256)
    for i in 0..<256 {
      let c = Float(i) / 255.0
      sLut[i] = (c <= 0.04045) ? (c / 12.92) : pow((c + 0.055) / 1.055, 2.4)
    }
    self.srgbToLinLUT = sLut

    var bLut = [Float](repeating: 0, count: Self.histBins)
    let denom = Float(Self.histBins - 1)
    for i in 0..<Self.histBins {
      let t = Float(i) / denom
      bLut[i] = t * t
    }
    self.binToLinLUT = bLut

    let totalCells = Self.gridW * Self.gridH
    var weights = [Float](repeating: 0, count: totalCells)
    var weightsInt = [Int](repeating: 0, count: totalCells)
    var wSum: Float = 0
    var wIntSum = 0
    for gy in 0..<Self.gridH {
      let ny = (Float(gy) + 0.5) / Float(Self.gridH)
      let dy = ny - 0.55
      for gx in 0..<Self.gridW {
        let nx = (Float(gx) + 0.5) / Float(Self.gridW)
        let dx = nx - 0.50
        let w = exp(-(dx * dx + dy * dy) / 0.10)
        let idx = gy * Self.gridW + gx
        weights[idx] = w
        let wi = max(1, Int((w * 256.0).rounded()))
        weightsInt[idx] = wi
        wSum += w
        wIntSum += wi
      }
    }
    self.subjectWeights = weights
    self.subjectWeightsInt = weightsInt
    self.subjectWeightSum = max(wSum, 1e-5)
    self.subjectWeightIntTotal = max(wIntSum, 1)
    self.globalHist = [Int](repeating: 0, count: Self.histBins)
    self.subjHist = [Int](repeating: 0, count: Self.histBins)
  }

  func reset() {
    frameCounter = 0
    targetEv = 0
    targetShadow = 0
    targetHighlight = 0
    emaEv = 0
    emaShadow = 0
    emaHighlight = 0
    lastStepTime = 0
    outputLock.lock()
    latestUniform = .zero
    lastP50 = 0.18
    lastP99 = 0.85
    lastClipRatio = 0.0
    outputLock.unlock()
  }

  func latestHighlightMetrics() -> (p50: Float, p99: Float, clipRatio: Float) {
    outputLock.lock()
    let m = (lastP50, lastP99, lastClipRatio)
    outputLock.unlock()
    return m
  }

  func currentUniform() -> SIMD4<Float> {
    outputLock.lock()
    let u = latestUniform
    outputLock.unlock()
    return u
  }

  private static func smoothstep(_ edge0: Float, _ edge1: Float, _ x: Float) -> Float {
    let denom = edge1 - edge0
    if abs(denom) < 1e-7 { return x >= edge1 ? 1.0 : 0.0 }
    let t = max(0.0, min(1.0, (x - edge0) / denom))
    return t * t * (3.0 - 2.0 * t)
  }

  func sampleAndUpdate(
    pixelBuffer: CVPixelBuffer,
    enabled: Bool,
    scale: Float,
    manualExposureBias: Float,
    forceAnalyzeForMetering: Bool = false
  ) -> SIMD4<Float> {
    if !enabled || abs(manualExposureBias) > 0.05 {
      if forceAnalyzeForMetering {
        let shouldAnalyze = (frameCounter % Self.analyzeEveryFrames == 0)
        frameCounter &+= 1
        if shouldAnalyze {
          analyzeScene(pixelBuffer: pixelBuffer, shadowScale: max(0.0, min(1.0, scale)))
        }
        emaEv = 0
        emaShadow = 0
        emaHighlight = 0
        targetEv = 0
        targetShadow = 0
        targetHighlight = 0
        outputLock.lock()
        latestUniform = .zero
        outputLock.unlock()
        return .zero
      }
      if emaEv != 0 || emaShadow != 0 || emaHighlight != 0 || targetEv != 0 || targetShadow != 0 || targetHighlight != 0 {
        reset()
      }
      return .zero
    }

    let shouldAnalyze = (frameCounter % Self.analyzeEveryFrames == 0)
    frameCounter &+= 1

    if shouldAnalyze {
      analyzeScene(pixelBuffer: pixelBuffer, shadowScale: max(0.0, min(1.0, scale)))
    }

    let now = CACurrentMediaTime()
    let dt = (lastStepTime > 0 && now > lastStepTime) ? min(0.25, now - lastStepTime) : (1.0 / 60.0)
    lastStepTime = now
    // Smooth EMA (~0.25s time constant; capped at alpha=0.18 per step for zero flicker).
    let alpha = min(0.18, max(0.04, Float(1.0 - exp(-dt / 0.25))))

    emaEv += (targetEv - emaEv) * alpha
    emaShadow += (targetShadow - emaShadow) * alpha
    emaHighlight += (targetHighlight - emaHighlight) * alpha

    let out = SIMD4<Float>(emaEv, emaShadow, emaHighlight, 0.0)
    outputLock.lock()
    latestUniform = out
    outputLock.unlock()
    return out
  }

  private func analyzeScene(pixelBuffer: CVPixelBuffer, shadowScale: Float) {
    let lockStatus = CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
    guard lockStatus == kCVReturnSuccess else { return }
    defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }

    let isPlanar = CVPixelBufferIsPlanar(pixelBuffer)
    let width = isPlanar ? CVPixelBufferGetWidthOfPlane(pixelBuffer, 0) : CVPixelBufferGetWidth(pixelBuffer)
    let height = isPlanar ? CVPixelBufferGetHeightOfPlane(pixelBuffer, 0) : CVPixelBufferGetHeight(pixelBuffer)
    let bytesPerRow = isPlanar ? CVPixelBufferGetBytesPerRowOfPlane(pixelBuffer, 0) : CVPixelBufferGetBytesPerRow(pixelBuffer)
    guard width >= 4, height >= 4 else { return }

    let baseRaw = isPlanar ? CVPixelBufferGetBaseAddressOfPlane(pixelBuffer, 0) : CVPixelBufferGetBaseAddress(pixelBuffer)
    guard let baseRaw else { return }
    let bytes = baseRaw.assumingMemoryBound(to: UInt8.self)

    let pixelFmt = CVPixelBufferGetPixelFormatType(pixelBuffer)
    let isBGRA = (!isPlanar && pixelFmt == kCVPixelFormatType_32BGRA)
    let isRGBAHalf = (!isPlanar && pixelFmt == kCVPixelFormatType_64RGBAHalf)
    if isBGRA && bytesPerRow < width * 4 { return }
    if isRGBAHalf && bytesPerRow < width * 8 { return }
    if !isBGRA && !isRGBAHalf && bytesPerRow < width { return }

    for i in 0..<Self.histBins {
      globalHist[i] = 0
      subjHist[i] = 0
    }

    let maxBinFloat = Float(Self.histBins - 1)
    let totalSamples = Self.gridW * Self.gridH
    var logSubjSum: Float = 0
    var hiClipCount = 0

    for gy in 0..<Self.gridH {
      let py = min(height - 1, (gy * height) / Self.gridH)
      let rowOffset = py * bytesPerRow
      let gridRow = gy * Self.gridW
      for gx in 0..<Self.gridW {
        let px = min(width - 1, (gx * width) / Self.gridW)
        let linL: Float
        let maxLin: Float
        if isBGRA {
          let o = rowOffset + px * 4
          let b = Int(bytes[o])
          let g = Int(bytes[o + 1])
          let r = Int(bytes[o + 2])
          let linR = srgbToLinLUT[r]
          let linG = srgbToLinLUT[g]
          let linB = srgbToLinLUT[b]
          linL = 0.2126 * linR + 0.7152 * linG + 0.0722 * linB
          maxLin = max(linR, max(linG, linB))
        } else if isRGBAHalf {
          let o = rowOffset + px * 8
          let rH = UInt16(bytes[o]) | (UInt16(bytes[o + 1]) << 8)
          let gH = UInt16(bytes[o + 2]) | (UInt16(bytes[o + 3]) << 8)
          let bH = UInt16(bytes[o + 4]) | (UInt16(bytes[o + 5]) << 8)
          let rIdx = min(255, max(0, Int((trouvailleHalfToFloat(rH) * 255.0) + 0.5)))
          let gIdx = min(255, max(0, Int((trouvailleHalfToFloat(gH) * 255.0) + 0.5)))
          let bIdx = min(255, max(0, Int((trouvailleHalfToFloat(bH) * 255.0) + 0.5)))
          let linR = srgbToLinLUT[rIdx]
          let linG = srgbToLinLUT[gIdx]
          let linB = srgbToLinLUT[bIdx]
          linL = 0.2126 * linR + 0.7152 * linG + 0.0722 * linB
          maxLin = max(linR, max(linG, linB))
        } else {
          let yVal = Int(bytes[rowOffset + px])
          linL = srgbToLinLUT[yVal]
          maxLin = linL
        }
        if maxLin > 0.88 { hiClipCount &+= 1 }

        let bin = min(Self.histBins - 1, max(0, Int((sqrt(max(0.0, linL)) * maxBinFloat) + 0.5)))
        let cellIdx = gridRow + gx
        globalHist[bin] &+= 1
        subjHist[bin] &+= subjectWeightsInt[cellIdx]
        logSubjSum += subjectWeights[cellIdx] * log2(max(linL, 1e-4))
      }
    }

    // Extract global linear percentiles p05, p50, p95, p99 from 512-bin sqrt histogram.
    let t05 = max(1, Int(Float(totalSamples) * 0.05))
    let t50 = max(1, Int(Float(totalSamples) * 0.50))
    let t95 = max(1, Int(Float(totalSamples) * 0.95))
    let t99 = max(1, Int(Float(totalSamples) * 0.99))

    var acc = 0
    var p05: Float = 0.0
    var p50: Float = 0.18
    var p95: Float = 0.75
    var p99: Float = 0.90
    var got05 = false
    var got50 = false
    var got95 = false

    for b in 0..<Self.histBins {
      acc &+= globalHist[b]
      if !got05 && acc >= t05 {
        p05 = binToLinLUT[b]
        got05 = true
      }
      if !got50 && acc >= t50 {
        p50 = binToLinLUT[b]
        got50 = true
      }
      if !got95 && acc >= t95 {
        p95 = binToLinLUT[b]
        got95 = true
      }
      if acc >= t99 {
        p99 = binToLinLUT[b]
        break
      }
    }

    // Extract weighted subject upper quartile subjP75 (chiaroscuro guard).
    let tSubj75 = max(1, Int(Float(subjectWeightIntTotal) * 0.75))
    var subjAcc = 0
    var subjP75: Float = 0.18
    for b in 0..<Self.histBins {
      subjAcc &+= subjHist[b]
      if subjAcc >= tSubj75 {
        subjP75 = binToLinLUT[b]
        break
      }
    }

    let keySubj = exp2(logSubjSum / subjectWeightSum)

    // Continuous scene classification synced with Editorial Auto Darkroom v3 (autoTone.ts).
    let lowLight = Self.smoothstep(0.14, 0.025, p50)
    let backlit = Self.smoothstep(0.12, 0.032, p50) * Self.smoothstep(0.42, 0.68, p95)
    let subjectDark = Self.smoothstep(0.11, 0.032, keySubj) * (1.0 - 0.55 * Self.smoothstep(0.22, 0.45, subjP75))
    let nightDark = lowLight * (1.0 - Self.smoothstep(0.28, 0.55, p95))

    let clipRatio = Float(hiClipCount) / Float(max(1, totalSamples))
    outputLock.lock()
    lastP50 = p50
    lastP99 = p99
    lastClipRatio = clipRatio
    outputLock.unlock()
    let harshSun = Self.smoothstep(0.52, 0.85, p95) * Self.smoothstep(0.015, 0.14, clipRatio)
    let brightSky = Self.smoothstep(0.62, 0.86, p95) * (1.0 - harshSun)

    let stockEvCap: Float = shadowScale <= 0.45 ? 0.24 : 0.60
    let evCap = min(stockEvCap, max(0.0, log2(0.95 / max(p99, 0.08))))
    let rawEv = nightDark * 0.56
      + backlit * subjectDark * 0.32
      + Self.smoothstep(0.13, 0.06, p50) * 0.10
    let smartEv = min(evCap, max(0.0, rawEv))

    let baseShadow = backlit * (0.35 + 1.35 * subjectDark)
      + nightDark * 0.95
      + (p05 < 0.005 ? 0.20 * max(backlit, nightDark) : 0.0)
    let drShadow = harshSun * Self.smoothstep(0.05, 0.01, p05) * 0.65
    let rawShadow = max(baseShadow, drShadow)
    let smartShadow = min(1.75, max(0.0, rawShadow)) * shadowScale

    let legacyHi = backlit * 0.42 + Self.smoothstep(0.76, 0.94, p99) * 0.25
    let dynamicHi = harshSun * 0.65 + brightSky * 0.24 + Self.smoothstep(0.72, 0.94, p99) * 0.26
    let smartHighlight = -min(0.75, max(0.0, max(legacyHi, dynamicHi)))

    targetEv = smartEv
    targetShadow = smartShadow
    targetHighlight = smartHighlight
  }

  /// One-shot scene analysis for still-photo Metal export when `smartLight == true`.
  static func analyzeStillImage(
    _ image: CIImage,
    ciContext: CIContext,
    shadowScale: Float,
    flashFired: Bool = false
  ) -> SIMD4<Float> {
    let ext = image.extent
    guard ext.width >= 4, ext.height >= 4 else { return .zero }
    let sx = CGFloat(gridW) / ext.width
    let sy = CGFloat(gridH) / ext.height
    let scaled = image
      .transformed(by: CGAffineTransform(translationX: -ext.minX, y: -ext.minY))
      .transformed(by: CGAffineTransform(scaleX: sx, y: sy))
    let rowBytes = gridW * 4
    var rgba = [UInt8](repeating: 0, count: rowBytes * gridH)
    let cs = CGColorSpace(name: CGColorSpace.displayP3)
      ?? CGColorSpace(name: CGColorSpace.sRGB)
      ?? CGColorSpaceCreateDeviceRGB()
    ciContext.render(
      scaled,
      toBitmap: &rgba,
      rowBytes: rowBytes,
      bounds: CGRect(x: 0, y: 0, width: gridW, height: gridH),
      format: .RGBA8,
      colorSpace: cs
    )

    let analyzer = TrouvailleSmartLightAnalyzer()
    let maxBinFloat = Float(histBins - 1)
    let totalSamples = gridW * gridH
    var logSubjSum: Float = 0
    var hiClipCount = 0
    for gy in 0..<gridH {
      let rowOffset = gy * rowBytes
      let gridRow = gy * gridW
      for gx in 0..<gridW {
        let o = rowOffset + gx * 4
        let r = Int(rgba[o])
        let g = Int(rgba[o + 1])
        let b = Int(rgba[o + 2])
        let linR = analyzer.srgbToLinLUT[r]
        let linG = analyzer.srgbToLinLUT[g]
        let linB = analyzer.srgbToLinLUT[b]
        let linL = 0.2126 * linR + 0.7152 * linG + 0.0722 * linB
        if max(linR, max(linG, linB)) > 0.88 { hiClipCount &+= 1 }
        let bin = min(histBins - 1, max(0, Int((sqrt(max(0.0, linL)) * maxBinFloat) + 0.5)))
        let cellIdx = gridRow + gx
        analyzer.globalHist[bin] &+= 1
        analyzer.subjHist[bin] &+= analyzer.subjectWeightsInt[cellIdx]
        logSubjSum += analyzer.subjectWeights[cellIdx] * log2(max(linL, 1e-4))
      }
    }

    let t05 = max(1, Int(Float(totalSamples) * 0.05))
    let t50 = max(1, Int(Float(totalSamples) * 0.50))
    let t95 = max(1, Int(Float(totalSamples) * 0.95))
    let t99 = max(1, Int(Float(totalSamples) * 0.99))
    var acc = 0
    var p05: Float = 0.0
    var p50: Float = 0.18
    var p95: Float = 0.75
    var p99: Float = 0.90
    var got05 = false
    var got50 = false
    var got95 = false
    for b in 0..<histBins {
      acc &+= analyzer.globalHist[b]
      if !got05 && acc >= t05 { p05 = analyzer.binToLinLUT[b]; got05 = true }
      if !got50 && acc >= t50 { p50 = analyzer.binToLinLUT[b]; got50 = true }
      if !got95 && acc >= t95 { p95 = analyzer.binToLinLUT[b]; got95 = true }
      if acc >= t99 { p99 = analyzer.binToLinLUT[b]; break }
    }

    let tSubj75 = max(1, Int(Float(analyzer.subjectWeightIntTotal) * 0.75))
    var subjAcc = 0
    var subjP75: Float = 0.18
    for b in 0..<histBins {
      subjAcc &+= analyzer.subjHist[b]
      if subjAcc >= tSubj75 { subjP75 = analyzer.binToLinLUT[b]; break }
    }

    let keySubj = exp2(logSubjSum / analyzer.subjectWeightSum)
    let clampedScale = max(0.0, min(1.0, shadowScale))
    if flashFired {
      // Never lift dark direct-flash room backgrounds into noisy grey haze; only tame specular peaks.
      let flashHighlight = -min(0.42, max(0.0, smoothstep(0.74, 0.94, p99) * 0.34))
      return SIMD4<Float>(0.0, 0.0, flashHighlight, 0.0)
    }
    let lowLight = smoothstep(0.14, 0.025, p50)
    let backlit = smoothstep(0.12, 0.032, p50) * smoothstep(0.42, 0.68, p95)
    let subjectDark = smoothstep(0.11, 0.032, keySubj) * (1.0 - 0.55 * smoothstep(0.22, 0.45, subjP75))
    let nightDark = lowLight * (1.0 - smoothstep(0.28, 0.55, p95))

    let clipRatio = Float(hiClipCount) / Float(max(1, totalSamples))
    let harshSun = smoothstep(0.52, 0.85, p95) * smoothstep(0.015, 0.14, clipRatio)
    let brightSky = smoothstep(0.62, 0.86, p95) * (1.0 - harshSun)

    let stockEvCap: Float = clampedScale <= 0.45 ? 0.24 : 0.60
    let evCap = min(stockEvCap, max(0.0, log2(0.95 / max(p99, 0.08))))
    let rawEv = nightDark * 0.56 + backlit * subjectDark * 0.32 + smoothstep(0.13, 0.06, p50) * 0.10
    let smartEv = min(evCap, max(0.0, rawEv))

    let baseShadow = backlit * (0.35 + 1.35 * subjectDark)
      + nightDark * 0.95
      + (p05 < 0.005 ? 0.20 * max(backlit, nightDark) : 0.0)
    let drShadow = harshSun * smoothstep(0.05, 0.01, p05) * 0.65
    let rawShadow = max(baseShadow, drShadow)
    let smartShadow = min(1.75, max(0.0, rawShadow)) * clampedScale

    let legacyHi = backlit * 0.42 + smoothstep(0.76, 0.94, p99) * 0.25
    let dynamicHi = harshSun * 0.65 + brightSky * 0.24 + smoothstep(0.72, 0.94, p99) * 0.26
    let smartHighlight = -min(0.75, max(0.0, max(legacyHi, dynamicHi)))
    return SIMD4<Float>(smartEv, smartShadow, smartHighlight, 0.0)
  }
}

final class TrouvailleMetalFilmPipeline {
  let device: MTLDevice
  let commandQueue: MTLCommandQueue

  private let baseGradePSO: MTLComputePipelineState
  private let extractGlowPSO: MTLComputePipelineState
  private let blurHPSO: MTLComputePipelineState
  private let blurVPSO: MTLComputePipelineState
  private let compositePSO: MTLComputePipelineState
  private let dummyLutTexture: MTLTexture
  var fallbackLutTexture: MTLTexture { dummyLutTexture }
  private var textureCache: CVMetalTextureCache?

  private let poolLock = NSLock()
  private var cacheFlushCounter: UInt32 = 0
  private var baseTex: MTLTexture?
  private var glowTexA: MTLTexture?
  private var glowTexB: MTLTexture?

  init?(device: MTLDevice, commandQueue: MTLCommandQueue) {
    self.device = device
    self.commandQueue = commandQueue
    guard let library = device.makeDefaultLibrary(),
          let fBase = library.makeFunction(name: "trouvaille_base_grade"),
          let fGlow = library.makeFunction(name: "trouvaille_extract_glow"),
          let fBlurH = library.makeFunction(name: "trouvaille_blur_h"),
          let fBlurV = library.makeFunction(name: "trouvaille_blur_v"),
          let fComp = library.makeFunction(name: "trouvaille_composite_finish"),
          let psoBase = try? device.makeComputePipelineState(function: fBase),
          let psoGlow = try? device.makeComputePipelineState(function: fGlow),
          let psoBlurH = try? device.makeComputePipelineState(function: fBlurH),
          let psoBlurV = try? device.makeComputePipelineState(function: fBlurV),
          let psoComp = try? device.makeComputePipelineState(function: fComp) else {
      return nil
    }
    self.baseGradePSO = psoBase
    self.extractGlowPSO = psoGlow
    self.blurHPSO = psoBlurH
    self.blurVPSO = psoBlurV
    self.compositePSO = psoComp

    // 2x2x2 identity fallback LUT so texture(1) is always validly bound.
    let desc = MTLTextureDescriptor()
    desc.textureType = .type3D
    desc.pixelFormat = .rgba16Unorm
    desc.width = 2
    desc.height = 2
    desc.depth = 2
    desc.usage = [.shaderRead]
    desc.storageMode = .shared
    guard let dummy = device.makeTexture(descriptor: desc) else { return nil }
    var idData = [UInt16](repeating: 0, count: 2 * 2 * 2 * 4)
    for b in 0..<2 {
      for g in 0..<2 {
        for r in 0..<2 {
          let idx = ((b * 2 + g) * 2 + r) * 4
          idData[idx] = UInt16(r * 65535)
          idData[idx + 1] = UInt16(g * 65535)
          idData[idx + 2] = UInt16(b * 65535)
          idData[idx + 3] = 65535
        }
      }
    }
    idData.withUnsafeBytes { ptr in
      guard let base = ptr.baseAddress else { return }
      dummy.replace(
        region: MTLRegionMake3D(0, 0, 0, 2, 2, 2),
        mipmapLevel: 0,
        slice: 0,
        withBytes: base,
        bytesPerRow: 2 * 8,
        bytesPerImage: 2 * 2 * 8
      )
    }
    self.dummyLutTexture = dummy

    var cache: CVMetalTextureCache?
    CVMetalTextureCacheCreate(kCFAllocatorDefault, nil, device, nil, &cache)
    self.textureCache = cache
  }

  /// Builds a hardware-filterable 3D LUT texture (`.rgba16Unorm`) from base64 RGBA Uint8 cube data
  /// in Trouvaille's `bakeNativePreviewLook` layout `((g * size + b) * size + r) * 4`.
  func makeLutTexture(fromCubeBase64 base64: String) -> (texture: MTLTexture, size: Int)? {
    guard let raw = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) else { return nil }
    let size: Int
    if raw.count == 33 * 33 * 33 * 4 {
      size = 33
    } else if raw.count == 64 * 64 * 64 * 4 {
      size = 64
    } else {
      return nil
    }

    let desc = MTLTextureDescriptor()
    desc.textureType = .type3D
    desc.pixelFormat = .rgba16Unorm
    desc.width = size
    desc.height = size
    desc.depth = size
    desc.usage = [.shaderRead]
    desc.storageMode = .shared
    guard let tex = device.makeTexture(descriptor: desc) else { return nil }

    var u16 = [UInt16](repeating: 0, count: size * size * size * 4)
    raw.withUnsafeBytes { buf in
      guard let src = buf.bindMemory(to: UInt8.self).baseAddress else { return }
      for b in 0..<size {
        for g in 0..<size {
          for r in 0..<size {
            let srcIdx = ((g * size + b) * size + r) * 4
            let dstIdx = ((b * size + g) * size + r) * 4
            u16[dstIdx] = UInt16(src[srcIdx]) &* 257
            u16[dstIdx + 1] = UInt16(src[srcIdx + 1]) &* 257
            u16[dstIdx + 2] = UInt16(src[srcIdx + 2]) &* 257
            u16[dstIdx + 3] = 65535
          }
        }
      }
    }
    u16.withUnsafeBytes { ptr in
      guard let base = ptr.baseAddress else { return }
      tex.replace(
        region: MTLRegionMake3D(0, 0, 0, size, size, size),
        mipmapLevel: 0,
        slice: 0,
        withBytes: base,
        bytesPerRow: size * 8,
        bytesPerImage: size * size * 8
      )
    }
    return (tex, size)
  }

  /// IEEE-754 Float32 -> binary16 conversion (portable across arm64 devices & x86_64 simulator).
  private static func float32ToFloat16Bits(_ value: Float) -> UInt16 {
    if !value.isFinite {
      return value.isNaN ? 0 : (value > 0 ? 0x7BFF : 0xFBFF)
    }
    let bits = value.bitPattern
    let sign = UInt16((bits >> 16) & 0x8000)
    let exp = Int((bits >> 23) & 0xFF) - 127
    let frac = bits & 0x007F_FFFF
    if exp > 15 {
      return sign | 0x7BFF
    }
    if exp < -14 {
      let shift = -14 - exp
      if shift > 24 { return sign }
      let mant = (frac | 0x0080_0000) >> (shift + 13)
      return sign | UInt16(mant)
    }
    let hFrac = UInt16((frac + 0x0000_1000) >> 13)
    if hFrac >= 0x0400 {
      let nextExp = exp + 16
      if nextExp > 30 { return sign | 0x7BFF }
      return sign | UInt16(nextExp << 10)
    }
    let hExp = UInt16((exp + 15) << 10)
    return sign | hExp | hFrac
  }

  /// Builds a hardware trilinear-filterable 3D LUT texture (`.rgba16Float`, zero 8-bit quantization)
  /// from base64 Float32 RGBA cube data in r-fastest `((b * size + g) * size + r) * 4` layout.
  func makeFloatLutTexture(fromFloat32Base64 base64: String, dimension: Int = 33) -> (texture: MTLTexture, size: Int)? {
    guard let raw = Data(base64Encoded: base64, options: .ignoreUnknownCharacters), !raw.isEmpty else {
      return nil
    }
    let size: Int
    let reqBytes = dimension * dimension * dimension * 4 * MemoryLayout<Float>.size
    if dimension >= 2 && dimension <= 65 && raw.count == reqBytes {
      size = dimension
    } else if raw.count == 33 * 33 * 33 * 16 {
      size = 33
    } else if raw.count == 64 * 64 * 64 * 16 {
      size = 64
    } else {
      return nil
    }

    let desc = MTLTextureDescriptor()
    desc.textureType = .type3D
    desc.pixelFormat = .rgba16Float
    desc.width = size
    desc.height = size
    desc.depth = size
    desc.usage = [.shaderRead]
    desc.storageMode = .shared
    guard let tex = device.makeTexture(descriptor: desc) else { return nil }

    let floatCount = size * size * size * 4
    var floats = [Float](repeating: 0, count: floatCount)
    _ = floats.withUnsafeMutableBytes { dst in
      raw.copyBytes(to: dst)
    }
    var halfBits = [UInt16](repeating: 0, count: floatCount)
    var i = 0
    while i < floatCount {
      halfBits[i] = Self.float32ToFloat16Bits(floats[i])
      halfBits[i + 1] = Self.float32ToFloat16Bits(floats[i + 1])
      halfBits[i + 2] = Self.float32ToFloat16Bits(floats[i + 2])
      halfBits[i + 3] = 0x3C00 // 1.0h
      i += 4
    }
    halfBits.withUnsafeBytes { ptr in
      guard let base = ptr.baseAddress else { return }
      tex.replace(
        region: MTLRegionMake3D(0, 0, 0, size, size, size),
        mipmapLevel: 0,
        slice: 0,
        withBytes: base,
        bytesPerRow: size * 8,
        bytesPerImage: size * size * 8
      )
    }
    return (tex, size)
  }

  func flushTextureCache() {
    if let cache = textureCache {
      CVMetalTextureCacheFlush(cache, 0)
    }
  }

  func releaseIntermediatePool() {
    poolLock.lock()
    baseTex = nil
    glowTexA = nil
    glowTexB = nil
    cacheFlushCounter = 0
    poolLock.unlock()
    flushTextureCache()
  }

  func makeZeroCopyTexture(from pixelBuffer: CVPixelBuffer, pixelFormat: MTLPixelFormat) -> (cvTexture: CVMetalTexture, texture: MTLTexture)? {
    guard let cache = textureCache else { return nil }
    poolLock.lock()
    cacheFlushCounter &+= 1
    let shouldFlush = (cacheFlushCounter % 120) == 0
    poolLock.unlock()
    if shouldFlush {
      CVMetalTextureCacheFlush(cache, 0)
    }
    let w = CVPixelBufferGetWidth(pixelBuffer)
    let h = CVPixelBufferGetHeight(pixelBuffer)
    guard w > 0, h > 0 else { return nil }
    var cvTexOut: CVMetalTexture?
    let status = CVMetalTextureCacheCreateTextureFromImage(
      kCFAllocatorDefault,
      cache,
      pixelBuffer,
      nil,
      pixelFormat,
      w,
      h,
      0,
      &cvTexOut
    )
    guard status == kCVReturnSuccess,
          let cvTex = cvTexOut,
          let mtlTex = CVMetalTextureGetTexture(cvTex) else {
      return nil
    }
    return (cvTex, mtlTex)
  }

  private func ensureIntermediateTextures(width: Int, height: Int) -> (base: MTLTexture, glowA: MTLTexture, glowB: MTLTexture)? {
    poolLock.lock()
    defer { poolLock.unlock() }

    let gw = max(1, width / 4)
    let gh = max(1, height / 4)

    if baseTex == nil || baseTex?.width != width || baseTex?.height != height {
      let desc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba16Float, width: width, height: height, mipmapped: false)
      desc.storageMode = .private
      desc.usage = [.shaderRead, .shaderWrite]
      baseTex = device.makeTexture(descriptor: desc)
    }
    if glowTexA == nil || glowTexA?.width != gw || glowTexA?.height != gh {
      let gDesc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba16Float, width: gw, height: gh, mipmapped: false)
      gDesc.storageMode = .private
      gDesc.usage = [.shaderRead, .shaderWrite]
      glowTexA = device.makeTexture(descriptor: gDesc)
      glowTexB = device.makeTexture(descriptor: gDesc)
    }
    guard let b = baseTex, let ga = glowTexA, let gb = glowTexB else { return nil }
    return (b, ga, gb)
  }

  private func dispatch(encoder: MTLComputeCommandEncoder, pso: MTLComputePipelineState, width: Int, height: Int) {
    let w = max(1, pso.threadExecutionWidth)
    let h = max(1, pso.maxTotalThreadsPerThreadgroup / w)
    let tgSize = MTLSize(width: w, height: h, depth: 1)
    let gridGroups = MTLSize(width: (width + w - 1) / w, height: (height + h - 1) / h, depth: 1)
    encoder.setComputePipelineState(pso)
    encoder.dispatchThreadgroups(gridGroups, threadsPerThreadgroup: tgSize)
  }

  /// Encodes the full 3-stage film pipeline into `commandBuffer`. Returns retained CVMetalTexture refs so the caller
  /// (or completion handler) keeps them alive until the GPU finishes.
  @discardableResult
  func encode(
    sourcePixelBuffer: CVPixelBuffer,
    destinationTexture: MTLTexture,
    lutTexture: MTLTexture?,
    uniforms inputUniforms: TrouvailleFilmUniforms,
    commandBuffer: MTLCommandBuffer,
    sourcePixelFormat: MTLPixelFormat = .bgra8Unorm
  ) -> Bool {
    guard let srcWrap = makeZeroCopyTexture(from: sourcePixelBuffer, pixelFormat: sourcePixelFormat) else {
      return false
    }
    let dstW = destinationTexture.width
    let dstH = destinationTexture.height
    guard dstW > 1, dstH > 1,
          let pool = ensureIntermediateTextures(width: dstW, height: dstH) else {
      return false
    }

    var u = inputUniforms
    let hasGlow = u.effectsA.y > 0.005 || u.effectsA.z > 0.005

    guard let enc = commandBuffer.makeComputeCommandEncoder() else { return false }

    // Pass 1: Base grade + unclamped 3D LUT -> rgba16Float baseTex
    enc.setTexture(srcWrap.texture, index: 0)
    enc.setTexture(lutTexture ?? dummyLutTexture, index: 1)
    enc.setTexture(pool.base, index: 2)
    enc.setBytes(&u, length: MemoryLayout<TrouvailleFilmUniforms>.stride, index: 0)
    dispatch(encoder: enc, pso: baseGradePSO, width: dstW, height: dstH)

    // Pass 2: Quarter-res unclamped red-weighted halation + bloom + separable Gaussian blur
    if hasGlow {
      let gw = pool.glowA.width
      let gh = pool.glowA.height

      enc.setTexture(pool.base, index: 0)
      enc.setTexture(pool.glowA, index: 1)
      enc.setBytes(&u, length: MemoryLayout<TrouvailleFilmUniforms>.stride, index: 0)
      dispatch(encoder: enc, pso: extractGlowPSO, width: gw, height: gh)

      enc.setTexture(pool.glowA, index: 0)
      enc.setTexture(pool.glowB, index: 1)
      enc.setBytes(&u, length: MemoryLayout<TrouvailleFilmUniforms>.stride, index: 0)
      dispatch(encoder: enc, pso: blurHPSO, width: gw, height: gh)

      enc.setTexture(pool.glowB, index: 0)
      enc.setTexture(pool.glowA, index: 1)
      enc.setBytes(&u, length: MemoryLayout<TrouvailleFilmUniforms>.stride, index: 0)
      dispatch(encoder: enc, pso: blurVPSO, width: gw, height: gh)
    }

    // Pass 3: Pre-grain 0.45px softening + halation/bloom + log-density grain + vignette + focus peaking
    enc.setTexture(pool.base, index: 0)
    enc.setTexture(pool.glowA, index: 1)
    enc.setTexture(destinationTexture, index: 2)
    enc.setBytes(&u, length: MemoryLayout<TrouvailleFilmUniforms>.stride, index: 0)
    dispatch(encoder: enc, pso: compositePSO, width: dstW, height: dstH)

    enc.endEncoding()

    // Retain zero-copy CVMetalTexture until GPU completes.
    let retainedRef = srcWrap.cvTexture
    commandBuffer.addCompletedHandler { _ in
      _ = retainedRef
    }
    return true
  }

  /// Encodes the 3-stage 16-bit half-float film pipeline for a full-resolution still photo using
  /// ephemeral `.private` intermediate textures so live 60fps viewfinder pools are never disturbed.
  /// Safe when `destinationTexture === sourceTexture` (uses separate compute encoders per pass).
  @discardableResult
  func encodeStillTexture(
    sourceTexture: MTLTexture,
    destinationTexture: MTLTexture,
    lutTexture: MTLTexture?,
    uniforms inputUniforms: TrouvailleFilmUniforms,
    commandBuffer: MTLCommandBuffer
  ) -> Bool {
    let dstW = destinationTexture.width
    let dstH = destinationTexture.height
    guard dstW > 1, dstH > 1 else { return false }

    let baseDesc = MTLTextureDescriptor.texture2DDescriptor(
      pixelFormat: .rgba16Float,
      width: dstW,
      height: dstH,
      mipmapped: false
    )
    baseDesc.storageMode = .private
    baseDesc.usage = [.shaderRead, .shaderWrite]
    guard let localBase = device.makeTexture(descriptor: baseDesc) else { return false }

    var u = inputUniforms
    let hasGlow = u.effectsA.y > 0.005 || u.effectsA.z > 0.005

    // Pass 1: Base grade + unclamped 3D LUT -> localBase (rgba16Float)
    guard let enc1 = commandBuffer.makeComputeCommandEncoder() else { return false }
    enc1.setTexture(sourceTexture, index: 0)
    enc1.setTexture(lutTexture ?? dummyLutTexture, index: 1)
    enc1.setTexture(localBase, index: 2)
    enc1.setBytes(&u, length: MemoryLayout<TrouvailleFilmUniforms>.stride, index: 0)
    dispatch(encoder: enc1, pso: baseGradePSO, width: dstW, height: dstH)
    enc1.endEncoding()

    // Pass 2: Quarter-res unclamped halation + bloom + separable Gaussian blur (only when active)
    var glowResult: MTLTexture = localBase
    if hasGlow {
      let gw = max(1, dstW / 4)
      let gh = max(1, dstH / 4)
      let glowDesc = MTLTextureDescriptor.texture2DDescriptor(
        pixelFormat: .rgba16Float,
        width: gw,
        height: gh,
        mipmapped: false
      )
      glowDesc.storageMode = .private
      glowDesc.usage = [.shaderRead, .shaderWrite]
      guard let localGlowA = device.makeTexture(descriptor: glowDesc),
            let localGlowB = device.makeTexture(descriptor: glowDesc),
            let enc2 = commandBuffer.makeComputeCommandEncoder() else {
        return false
      }
      enc2.setTexture(localBase, index: 0)
      enc2.setTexture(localGlowA, index: 1)
      enc2.setBytes(&u, length: MemoryLayout<TrouvailleFilmUniforms>.stride, index: 0)
      dispatch(encoder: enc2, pso: extractGlowPSO, width: gw, height: gh)

      enc2.setTexture(localGlowA, index: 0)
      enc2.setTexture(localGlowB, index: 1)
      enc2.setBytes(&u, length: MemoryLayout<TrouvailleFilmUniforms>.stride, index: 0)
      dispatch(encoder: enc2, pso: blurHPSO, width: gw, height: gh)

      enc2.setTexture(localGlowB, index: 0)
      enc2.setTexture(localGlowA, index: 1)
      enc2.setBytes(&u, length: MemoryLayout<TrouvailleFilmUniforms>.stride, index: 0)
      dispatch(encoder: enc2, pso: blurVPSO, width: gw, height: gh)
      enc2.endEncoding()
      glowResult = localGlowA
    }

    // Pass 3: Pre-grain softening (only when grain > 0.005) + halation/bloom + grain + vignette -> destinationTexture
    guard let enc3 = commandBuffer.makeComputeCommandEncoder() else { return false }
    enc3.setTexture(localBase, index: 0)
    enc3.setTexture(glowResult, index: 1)
    enc3.setTexture(destinationTexture, index: 2)
    enc3.setBytes(&u, length: MemoryLayout<TrouvailleFilmUniforms>.stride, index: 0)
    dispatch(encoder: enc3, pso: compositePSO, width: dstW, height: dstH)
    enc3.endEncoding()
    return true
  }

  static func computeAspectFillCropTransform(srcW: Float, srcH: Float, dstW: Float, dstH: Float, residualZoom: Float) -> SIMD4<Float> {
    let safeSrcW = max(1.0, srcW)
    let safeSrcH = max(1.0, srcH)
    let safeDstW = max(1.0, dstW)
    let safeDstH = max(1.0, dstH)
    let zoom = max(1.0, residualZoom)
    let scale = max(safeDstW / safeSrcW, safeDstH / safeSrcH) * zoom
    let visibleSrcW = safeDstW / scale
    let visibleSrcH = safeDstH / scale
    let uvScaleX = min(1.0, visibleSrcW / safeSrcW)
    let uvScaleY = min(1.0, visibleSrcH / safeSrcH)
    let uvOffsetX = (1.0 - uvScaleX) * 0.5
    let uvOffsetY = (1.0 - uvScaleY) * 0.5
    return SIMD4<Float>(uvScaleX, uvScaleY, uvOffsetX, uvOffsetY)
  }
}

// MARK: - CoreHaptics Mechanical Engine

private final class TrouvailleHapticsEngine {
  static let shared = TrouvailleHapticsEngine()

  private let queue = DispatchQueue(label: "com.syntheticae.trouvaille.haptics", qos: .userInteractive)
  private var engine: CHHapticEngine?
  private var needsStart = true

  private init() {}

  private func ensureEngine() -> CHHapticEngine? {
    guard CHHapticEngine.capabilitiesForHardware().supportsHaptics else { return nil }
    if engine == nil {
      do {
        let eng = try CHHapticEngine()
        eng.isAutoShutdownEnabled = true
        eng.stoppedHandler = { [weak self] _ in
          self?.needsStart = true
        }
        eng.resetHandler = { [weak self] in
          self?.needsStart = true
        }
        engine = eng
        needsStart = true
      } catch {
        return nil
      }
    }
    if needsStart, let eng = engine {
      do {
        try eng.start()
        needsStart = false
      } catch {
        return nil
      }
    }
    return engine
  }

  func play(kind: String, intensity: Float?, sharpness: Float?) {
    queue.async { [weak self] in
      guard let self else { return }
      if let eng = self.ensureEngine(), self.playCoreHaptic(on: eng, kind: kind, intensity: intensity, sharpness: sharpness) {
        return
      }
      // Graceful UIKit fallback when CoreHaptics is unavailable (e.g. older iPads / Simulator).
      DispatchQueue.main.async {
        switch kind {
        case "detent":
          let gen = UISelectionFeedbackGenerator()
          gen.selectionChanged()
        case "shutter", "heavy":
          let gen = UIImpactFeedbackGenerator(style: .heavy)
          gen.impactOccurred()
        case "filmAdvance", "medium":
          let gen = UIImpactFeedbackGenerator(style: .medium)
          gen.impactOccurred()
        case "success":
          let gen = UINotificationFeedbackGenerator()
          gen.notificationOccurred(.success)
        default:
          let gen = UIImpactFeedbackGenerator(style: .light)
          gen.impactOccurred()
        }
      }
    }
  }

  private func playCoreHaptic(on eng: CHHapticEngine, kind: String, intensity: Float?, sharpness: Float?) -> Bool {
    let clampedInt = intensity.map { max(0.05, min(1.0, $0)) }
    let clampedSharp = sharpness.map { max(0.05, min(1.0, $0)) }
    var events: [CHHapticEvent] = []

    switch kind {
    case "detent":
      let i = clampedInt ?? 0.58
      let s = clampedSharp ?? 0.82
      events = [
        CHHapticEvent(
          eventType: .hapticTransient,
          parameters: [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: i),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: s),
          ],
          relativeTime: 0
        )
      ]
    case "shutter":
      // Crisp 2-stage leaf-shutter release: sharp mechanical click + damped body thump.
      events = [
        CHHapticEvent(
          eventType: .hapticTransient,
          parameters: [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: clampedInt ?? 0.92),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: clampedSharp ?? 0.90),
          ],
          relativeTime: 0
        ),
        CHHapticEvent(
          eventType: .hapticTransient,
          parameters: [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: 0.48),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.28),
          ],
          relativeTime: 0.032
        ),
      ]
    case "filmAdvance":
      // Tactile 3-tooth film-advance ratchet cadence.
      events = [0.0, 0.028, 0.058].enumerated().map { idx, t in
        CHHapticEvent(
          eventType: .hapticTransient,
          parameters: [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: idx == 2 ? 0.72 : 0.46),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: idx == 2 ? 0.85 : 0.72),
          ],
          relativeTime: t
        )
      }
    case "success":
      events = [
        CHHapticEvent(
          eventType: .hapticTransient,
          parameters: [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: 0.55),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.60),
          ],
          relativeTime: 0
        ),
        CHHapticEvent(
          eventType: .hapticTransient,
          parameters: [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: 0.82),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.78),
          ],
          relativeTime: 0.075
        ),
      ]
    case "heavy":
      events = [
        CHHapticEvent(
          eventType: .hapticTransient,
          parameters: [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: clampedInt ?? 0.90),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: clampedSharp ?? 0.55),
          ],
          relativeTime: 0
        )
      ]
    case "medium":
      events = [
        CHHapticEvent(
          eventType: .hapticTransient,
          parameters: [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: clampedInt ?? 0.66),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: clampedSharp ?? 0.52),
          ],
          relativeTime: 0
        )
      ]
    default: // "light"
      events = [
        CHHapticEvent(
          eventType: .hapticTransient,
          parameters: [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: clampedInt ?? 0.42),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: clampedSharp ?? 0.48),
          ],
          relativeTime: 0
        )
      ]
    }

    do {
      let pattern = try CHHapticPattern(events: events, parameters: [])
      let player = try eng.makePlayer(with: pattern)
      try player.start(atTime: CHHapticTimeImmediate)
      return true
    } catch {
      needsStart = true
      return false
    }
  }
}

// MARK: - iOS 18 Camera Control Delegate Proxy

@available(iOS 18.0, *)
private final class TrouvailleCameraControlsProxy: NSObject, AVCaptureSessionControlsDelegate {
  weak var owner: TrouvailleCameraPlugin?

  init(owner: TrouvailleCameraPlugin) {
    self.owner = owner
  }

  func sessionControlsDidBecomeActive(_ session: AVCaptureSession) {
    owner?.emitCameraControlEvent(control: "state", value: nil, fullscreen: false, active: true)
  }

  func sessionControlsWillEnterFullscreenAppearance(_ session: AVCaptureSession) {
    owner?.emitCameraControlEvent(control: "state", value: nil, fullscreen: true, active: true)
  }

  func sessionControlsWillExitFullscreenAppearance(_ session: AVCaptureSession) {
    owner?.emitCameraControlEvent(control: "state", value: nil, fullscreen: false, active: true)
  }

  func sessionControlsDidBecomeInactive(_ session: AVCaptureSession) {
    owner?.emitCameraControlEvent(control: "state", value: nil, fullscreen: false, active: false)
  }
}

// MARK: - In-Memory Photo & Frame Scheme Store

private final class CameraFrameBufferStore {
  static let shared = CameraFrameBufferStore()

  private struct StoredPhoto {
    let data: Data
    let contentType: String
  }

  private let lock = NSLock()
  private let snapshotCIContext = CIContext(options: [.useSoftwareRenderer: false, .cacheIntermediates: false])
  private var latestJpeg: Data?
  private var latestPixelBuffer: CVPixelBuffer?
  private var latestPreviewMirror = false
  private var latestPreviewZoom: CGFloat = 1.0
  private var latestSeq = 0
  private var latestWidth = 0
  private var latestHeight = 0
  private var latestZoom: Double = 1.0
  private var latestFront = false
  private var photos: [String: StoredPhoto] = [:]
  private var photoOrder: [String] = []

  func updateLivePixelBuffer(_ pixelBuffer: CVPixelBuffer, mirror: Bool, zoom: CGFloat) {
    lock.lock()
    latestPixelBuffer = pixelBuffer
    latestPreviewMirror = mirror
    latestPreviewZoom = zoom
    lock.unlock()
  }

  func makeSnapshotJpeg(maxEdge: CGFloat = 360) -> Data? {
    lock.lock()
    let pb = latestPixelBuffer
    let mirror = latestPreviewMirror
    let zoom = latestPreviewZoom
    let fallbackJpeg = latestJpeg
    lock.unlock()

    if let pb {
      var img = CIImage(cvPixelBuffer: pb)
      if mirror {
        img = img.transformed(
          by: CGAffineTransform(scaleX: -1, y: 1).translatedBy(x: -img.extent.width, y: 0)
        )
      }
      if zoom > 1.01 {
        let ext = img.extent
        let cropW = ext.width / zoom
        let cropH = ext.height / zoom
        let cropRect = CGRect(
          x: ext.minX + (ext.width - cropW) * 0.5,
          y: ext.minY + (ext.height - cropH) * 0.5,
          width: cropW,
          height: cropH
        )
        img = img.cropped(to: cropRect)
          .transformed(by: CGAffineTransform(translationX: -cropRect.minX, y: -cropRect.minY))
      }
      let ext = img.extent
      let maxDim = max(ext.width, ext.height)
      if maxDim > maxEdge, maxDim > 1 {
        let scale = maxEdge / maxDim
        img = img.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
      }
      let cs = CGColorSpace(name: CGColorSpace.displayP3)
        ?? CGColorSpace(name: CGColorSpace.sRGB)
        ?? CGColorSpaceCreateDeviceRGB()
      if let data = snapshotCIContext.jpegRepresentation(
        of: img,
        colorSpace: cs,
        options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.84]
      ) {
        return data
      }
    }
    return fallbackJpeg
  }

  func updateFrame(jpeg: Data, width: Int, height: Int, zoom: Double, front: Bool) {
    lock.lock()
    defer { lock.unlock() }
    latestJpeg = jpeg
    latestSeq &+= 1
    latestWidth = width
    latestHeight = height
    latestZoom = zoom
    latestFront = front
  }

  func resetFrames() {
    lock.lock()
    defer { lock.unlock() }
    latestJpeg = nil
    latestPixelBuffer = nil
    latestSeq &+= 1
    latestWidth = 0
    latestHeight = 0
  }

  func purgeMemoryCaches() {
    lock.lock()
    latestJpeg = nil
    latestPixelBuffer = nil
    photos.removeAll()
    photoOrder.removeAll()
    latestSeq &+= 1
    latestWidth = 0
    latestHeight = 0
    lock.unlock()
    snapshotCIContext.clearCaches()
  }

  func readLatestFrame(afterSeq: Int) -> (data: Data, seq: Int, width: Int, height: Int, zoom: Double, front: Bool)? {
    lock.lock()
    defer { lock.unlock() }
    guard let jpeg = latestJpeg, latestSeq > afterSeq else { return nil }
    return (jpeg, latestSeq, latestWidth, latestHeight, latestZoom, latestFront)
  }

  func currentSeq() -> Int {
    lock.lock()
    defer { lock.unlock() }
    return latestSeq
  }

  func storePhoto(data: Data, contentType: String = "image/jpeg") -> String {
    let id = UUID().uuidString.lowercased()
    lock.lock()
    defer { lock.unlock() }
    photos[id] = StoredPhoto(data: data, contentType: contentType)
    photoOrder.append(id)
    while photoOrder.count > 10 {
      let oldest = photoOrder.removeFirst()
      photos.removeValue(forKey: oldest)
    }
    return id
  }

  func takePhoto(id: String) -> (data: Data, contentType: String)? {
    lock.lock()
    defer { lock.unlock() }
    guard let stored = photos[id] else { return nil }
    return (stored.data, stored.contentType)
  }
}

final class TrouvailleCameraFrameSchemeHandler: NSObject, WKURLSchemeHandler {
  private let mediaQueue = DispatchQueue(label: "com.trouvaille.media-scheme", qos: .userInitiated, attributes: .concurrent)
  private let taskLock = NSLock()
  private var stoppedTaskIds = Set<ObjectIdentifier>()

  private func isTaskStopped(_ task: WKURLSchemeTask) -> Bool {
    taskLock.lock()
    defer { taskLock.unlock() }
    return stoppedTaskIds.contains(ObjectIdentifier(task))
  }

  private func clearTaskStopped(_ task: WKURLSchemeTask) {
    taskLock.lock()
    stoppedTaskIds.remove(ObjectIdentifier(task))
    taskLock.unlock()
  }

  private func mediaMimeType(for ext: String) -> String {
    switch ext.lowercased() {
    case "mp4", "m4v": return "video/mp4"
    case "mov": return "video/quicktime"
    case "webm": return "video/webm"
    case "heic", "heif": return "image/heic"
    case "png": return "image/png"
    case "jpg", "jpeg": return "image/jpeg"
    default:
      if let uti = UTType(filenameExtension: ext), let mime = uti.preferredMIMEType {
        return mime
      }
      return "application/octet-stream"
    }
  }

  private func handleMediaRequest(_ urlSchemeTask: WKURLSchemeTask, url: URL) {
    let segments = url.pathComponents.filter { $0 != "/" }
    guard segments.count == 2 else {
      respondEmpty(urlSchemeTask, url: url, statusCode: 400)
      return
    }
    let folder = segments[0].lowercased()
    guard folder == "videos" || folder == "pieces" || folder == "photos" else {
      respondEmpty(urlSchemeTask, url: url, statusCode: 403)
      return
    }
    let rawName = segments[1].removingPercentEncoding ?? segments[1]
    let safeName = URL(fileURLWithPath: rawName).lastPathComponent
    guard !safeName.isEmpty, safeName != ".", safeName != "..", safeName == rawName else {
      respondEmpty(urlSchemeTask, url: url, statusCode: 400)
      return
    }
    guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
      respondEmpty(urlSchemeTask, url: url, statusCode: 500)
      return
    }
    let fileURL = docs.appendingPathComponent(folder, isDirectory: true).appendingPathComponent(safeName)
    let method = (urlSchemeTask.request.httpMethod ?? "GET").uppercased()
    let rangeHeader = urlSchemeTask.request.value(forHTTPHeaderField: "Range")

    mediaQueue.async { [weak self] in
      guard let self else { return }
      if self.isTaskStopped(urlSchemeTask) {
        self.clearTaskStopped(urlSchemeTask)
        return
      }
      guard FileManager.default.fileExists(atPath: fileURL.path),
            let attrs = try? FileManager.default.attributesOfItem(atPath: fileURL.path),
            let fileSizeNum = attrs[.size] as? NSNumber else {
        DispatchQueue.main.async {
          defer { self.clearTaskStopped(urlSchemeTask) }
          guard !self.isTaskStopped(urlSchemeTask) else { return }
          self.respondEmpty(urlSchemeTask, url: url, statusCode: 404)
        }
        return
      }

      let totalSize = fileSizeNum.int64Value
      let mimeType = self.mediaMimeType(for: fileURL.pathExtension)
      var headers: [String: String] = [
        "Content-Type": mimeType,
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-cache",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Range, If-None-Match",
        "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length",
      ]

      if method == "HEAD" {
        headers["Content-Length"] = String(totalSize)
        DispatchQueue.main.async {
          defer { self.clearTaskStopped(urlSchemeTask) }
          guard !self.isTaskStopped(urlSchemeTask) else { return }
          if let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) {
            urlSchemeTask.didReceive(resp)
            urlSchemeTask.didFinish()
          }
        }
        return
      }

      if totalSize <= 0 {
        headers["Content-Length"] = "0"
        DispatchQueue.main.async {
          defer { self.clearTaskStopped(urlSchemeTask) }
          guard !self.isTaskStopped(urlSchemeTask) else { return }
          if let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) {
            urlSchemeTask.didReceive(resp)
            urlSchemeTask.didFinish()
          }
        }
        return
      }

      var statusCode = 200
      var fromRange: Int64 = 0
      var toRange: Int64 = totalSize - 1

      if let rangeHeader, rangeHeader.lowercased().hasPrefix("bytes=") {
        let spec = String(rangeHeader.dropFirst(6)).split(separator: ",").first.map(String.init)?.trimmingCharacters(in: .whitespaces) ?? ""
        let parts = spec.split(separator: "-", omittingEmptySubsequences: false).map(String.init)
        if parts.count == 2 {
          if parts[0].isEmpty, let suffixLen = Int64(parts[1]), suffixLen > 0 {
            fromRange = max(0, totalSize - suffixLen)
            toRange = totalSize - 1
            statusCode = 206
          } else if let parsedFrom = Int64(parts[0]) {
            fromRange = parsedFrom
            if !parts[1].isEmpty, let parsedTo = Int64(parts[1]) {
              toRange = min(parsedTo, totalSize - 1)
            } else {
              // Cap open-ended Range reads to 2 MB so AVPlayer streams smoothly without large RAM spikes.
              toRange = min(totalSize - 1, fromRange + 2_097_151)
            }
            statusCode = 206
          }
        }
        if statusCode == 206 && (fromRange < 0 || fromRange >= totalSize || toRange < fromRange) {
          headers["Content-Range"] = "bytes */\(totalSize)"
          headers["Content-Length"] = "0"
          DispatchQueue.main.async {
            defer { self.clearTaskStopped(urlSchemeTask) }
            guard !self.isTaskStopped(urlSchemeTask) else { return }
            if let resp = HTTPURLResponse(url: url, statusCode: 416, httpVersion: "HTTP/1.1", headerFields: headers) {
              urlSchemeTask.didReceive(resp)
              urlSchemeTask.didFinish()
            }
          }
          return
        }
      }

      let length = Int(toRange - fromRange + 1)
      do {
        let handle = try FileHandle(forReadingFrom: fileURL)
        defer { try? handle.close() }
        try handle.seek(toOffset: UInt64(fromRange))
        let chunk = handle.readData(ofLength: length)
        let actualEnd = fromRange + Int64(max(0, chunk.count - 1))
        headers["Content-Length"] = String(chunk.count)
        if statusCode == 206 {
          headers["Content-Range"] = "bytes \(fromRange)-\(actualEnd)/\(totalSize)"
        }
        DispatchQueue.main.async {
          defer { self.clearTaskStopped(urlSchemeTask) }
          guard !self.isTaskStopped(urlSchemeTask) else { return }
          if let resp = HTTPURLResponse(url: url, statusCode: statusCode, httpVersion: "HTTP/1.1", headerFields: headers) {
            urlSchemeTask.didReceive(resp)
            if !chunk.isEmpty {
              urlSchemeTask.didReceive(chunk)
            }
            urlSchemeTask.didFinish()
          }
        }
      } catch {
        DispatchQueue.main.async {
          defer { self.clearTaskStopped(urlSchemeTask) }
          guard !self.isTaskStopped(urlSchemeTask) else { return }
          urlSchemeTask.didFailWithError(error)
        }
      }
    }
  }

  private func respondEmpty(_ urlSchemeTask: WKURLSchemeTask, url: URL, statusCode: Int) {
    let headers = ["Access-Control-Allow-Origin": "*", "Cache-Control": "no-store"]
    if let resp = HTTPURLResponse(url: url, statusCode: statusCode, httpVersion: "HTTP/1.1", headerFields: headers) {
      urlSchemeTask.didReceive(resp)
      urlSchemeTask.didFinish()
    } else {
      urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
    }
  }

  func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
    guard let url = urlSchemeTask.request.url else {
      urlSchemeTask.didFailWithError(URLError(.badURL))
      return
    }

    if urlSchemeTask.request.httpMethod?.uppercased() == "OPTIONS" {
      let headers = [
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Range, If-None-Match",
        "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length",
      ]
      if let resp = HTTPURLResponse(url: url, statusCode: 204, httpVersion: "HTTP/1.1", headerFields: headers) {
        urlSchemeTask.didReceive(resp)
        urlSchemeTask.didFinish()
      } else {
        urlSchemeTask.didFailWithError(URLError(.unknown))
      }
      return
    }

    if url.host == "media" {
      handleMediaRequest(urlSchemeTask, url: url)
      return
    }

    if url.host == "photo" {
      let id = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
      guard let stored = CameraFrameBufferStore.shared.takePhoto(id: id) else {
        respondEmpty(urlSchemeTask, url: url, statusCode: 404)
        return
      }
      let headers = [
        "Content-Type": stored.contentType,
        "Content-Length": String(stored.data.count),
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      ]
      if let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) {
        urlSchemeTask.didReceive(resp)
        urlSchemeTask.didReceive(stored.data)
        urlSchemeTask.didFinish()
      }
      return
    }

    if url.host == "frame", url.path == "/snapshot" {
      guard let jpeg = CameraFrameBufferStore.shared.makeSnapshotJpeg(maxEdge: 360) else {
        respondEmpty(urlSchemeTask, url: url, statusCode: 204)
        return
      }
      let headers = [
        "Content-Type": "image/jpeg",
        "Content-Length": String(jpeg.count),
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      ]
      if let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) {
        urlSchemeTask.didReceive(resp)
        urlSchemeTask.didReceive(jpeg)
        urlSchemeTask.didFinish()
      }
      return
    }

    let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
    let afterQuery = components?.queryItems?.first(where: { $0.name == "after" })?.value.flatMap(Int.init) ?? 0
    let ifNoneMatch = urlSchemeTask.request.value(forHTTPHeaderField: "If-None-Match").flatMap(Int.init) ?? 0
    let after = max(afterQuery, ifNoneMatch)

    guard let frame = CameraFrameBufferStore.shared.readLatestFrame(afterSeq: after) else {
      let seq = CameraFrameBufferStore.shared.currentSeq()
      let headers = [
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Expose-Headers": "X-Frame-Seq",
        "X-Frame-Seq": String(seq),
      ]
      if let resp = HTTPURLResponse(url: url, statusCode: 204, httpVersion: "HTTP/1.1", headerFields: headers) {
        urlSchemeTask.didReceive(resp)
        urlSchemeTask.didFinish()
      }
      return
    }

    let headers = [
      "Content-Type": "image/jpeg",
      "Content-Length": String(frame.data.count),
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Expose-Headers": "X-Frame-Seq, X-Frame-Width, X-Frame-Height, X-Zoom, X-Front",
      "X-Frame-Seq": String(frame.seq),
      "X-Frame-Width": String(frame.width),
      "X-Frame-Height": String(frame.height),
      "X-Zoom": String(format: "%.2f", frame.zoom),
      "X-Front": frame.front ? "1" : "0",
    ]
    if let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) {
      urlSchemeTask.didReceive(resp)
      urlSchemeTask.didReceive(frame.data)
      urlSchemeTask.didFinish()
    }
  }

  func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
    taskLock.lock()
    stoppedTaskIds.insert(ObjectIdentifier(urlSchemeTask))
    taskLock.unlock()
  }
}

// MARK: - Main Native Camera Plugin

@objc(TrouvailleCameraPlugin)
class TrouvailleCameraPlugin: CAPPlugin, CAPBridgedPlugin, AVCaptureVideoDataOutputSampleBufferDelegate, AVCaptureAudioDataOutputSampleBufferDelegate, AVCapturePhotoCaptureDelegate, PHPickerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
  let identifier = "TrouvailleCameraPlugin"
  let jsName = "TrouvailleCamera"
  let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "switchCamera", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setCaptureProfile", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setZoom", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setFocusPoint", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setExposureBias", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setMeteringMode", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setWhiteBalanceKelvin", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setManualFocus", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setExposureManual", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setFocusPeaking", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setNativeScopes", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "prepareVideoMode", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "capturePhoto", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "segmentImage", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setNativePreview", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setNativePreviewLook", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setNativeTonePad", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setLivePhotoEnabled", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "startDualCamera", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "stopDualCamera", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setDualCameraConfig", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "startDualRecording", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "stopDualRecording", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "saveImageToLibrary", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "saveRawToLibrary", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "renderRawDevelop", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "renderDepthPreview", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "exportPhotoNative", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "storeImportedPhotoNative", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setVideoEffects", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "startVideoRecording", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "stopVideoRecording", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setRecordingPaused", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "captureVideoSnapshot", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setTorch", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "pickVideo", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "saveVideoToLibrary", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "triggerMechanicalHaptic", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "requestAppReview", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "getKeychainItem", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setKeychainItem", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "requestCameraPermission", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "drainPendingDiagnostics", returnType: CAPPluginReturnPromise),
  ]

  // Concurrency queues
  private let sessionQueue = DispatchQueue(label: "com.syntheticae.trouvaille.camera")
  private let videoDataQueue = DispatchQueue(label: "com.syntheticae.trouvaille.videodata", qos: .userInteractive)
  private let processingQueue = DispatchQueue(label: "com.syntheticae.trouvaille.processing", qos: .userInitiated)
  private let visionQueue = DispatchQueue(label: "com.syntheticae.trouvaille.vision", qos: .utility)
  private let audioQueue = DispatchQueue(label: "com.syntheticae.trouvaille.audio", qos: .userInitiated)
  private let writerQueue = DispatchQueue(label: "com.syntheticae.trouvaille.videowriter", qos: .userInitiated)

  // Motion & orientation tracking
  private let motionManager = CMMotionManager()
  private let motionQueue: OperationQueue = {
    let q = OperationQueue()
    q.name = "com.syntheticae.trouvaille.motion"
    q.maxConcurrentOperationCount = 1
    return q
  }()
  private let gravityLock = NSLock()
  private var latestGravity = CMAcceleration(x: 0, y: -1, z: 0)
  private var lastOrientationEmitTime: CFTimeInterval = 0
  private var lastEmittedRotation: Int = 0
  private var lastEmittedRollDeg: Double = 0

  // Extended linear Display P3 CoreImage context + unified Metal pipeline
  private lazy var ciContext: CIContext = {
    let workingSpace = CGColorSpace(name: CGColorSpace.extendedLinearDisplayP3)
      ?? CGColorSpace(name: CGColorSpace.displayP3)
      ?? CGColorSpaceCreateDeviceRGB()
    let opts: [CIContextOption: Any] = [
      .workingColorSpace: workingSpace,
      .workingFormat: CIFormat.RGBAh,
      .cacheIntermediates: false,
    ]
    if let dev = metalDevice {
      return CIContext(mtlDevice: dev, options: opts)
    }
    var fallbackOpts = opts
    fallbackOpts[.useSoftwareRenderer] = false
    return CIContext(options: fallbackOpts)
  }()
  private lazy var metalDevice: MTLDevice? = MTLCreateSystemDefaultDevice()
  private lazy var metalQueue: MTLCommandQueue? = metalDevice?.makeCommandQueue()
  private var metalCIContext: CIContext? {
    metalDevice != nil ? ciContext : nil
  }
  private lazy var metalFilmPipeline: TrouvailleMetalFilmPipeline? = {
    guard let dev = metalDevice, let q = metalQueue else { return nil }
    return TrouvailleMetalFilmPipeline(device: dev, commandQueue: q)
  }()
  private lazy var recordingMetalPipeline: TrouvailleMetalFilmPipeline? = {
    guard let dev = metalDevice, let q = metalQueue else { return nil }
    return TrouvailleMetalFilmPipeline(device: dev, commandQueue: q)
  }()
  private lazy var stillV3Pipeline: TrouvailleStillV3Pipeline? = {
    guard let dev = metalDevice, let q = metalQueue else { return nil }
    return TrouvailleStillV3Pipeline(device: dev, commandQueue: q)
  }()
  private lazy var rawFusionPipeline: TrouvailleRawFusionPipeline? = {
    guard let dev = metalDevice, let q = metalQueue else { return nil }
    return TrouvailleRawFusionPipeline(device: dev, commandQueue: q)
  }()

  // Native Metal preview state (protected by previewLock)
  private var nativePreviewView: MetalPreviewView?
  private let previewLock = NSLock()
  private var previewLayer: CAMetalLayer?
  private var previewPixelSize: CGSize = .zero
  private var previewMirror = false
  private var previewZoom: CGFloat = 1.0
  private var previewCube: Data?
  private var previewLutTexture: MTLTexture?
  private var previewLutSize: Int = 33
  private var previewVignette: Double = 0.0
  private var previewHalation: Double = 0.0
  private var previewBloom: Double = 0.0
  private var previewGrain: Double = 0.0
  private var previewPreGrainSoften: Double = 0.45
  private var previewOrganicClarity: Double = 0.18
  private var previewGateWeave = false
  private var previewShutterFlicker = false
  private var previewFocusPeaking = false
  private var previewFocusPeakingThreshold: Double = 0.18
  private var previewHistogramEnabled = false
  private var previewZebraEnabled = false
  private var previewZebraThreshold: Double = 0.95
  private var lastHistogramEmitTime: CFTimeInterval = 0
  private var previewCcdMode = false
  private var previewWideColor = false
  private var previewSmartLightEnabled: Bool = true
  private var previewSmartLightScale: Float = 1.0
  private var previewTonePad: SIMD4<Float> = .zero
  private var previewFrameCounter: UInt64 = 0
  private let smartLightAnalyzer = TrouvailleSmartLightAnalyzer()

  // Session & hardware state
  private var sessionGeneration: Int = 0
  private var latestStartedSessionGen: Int = 0
  private var captureSession: AVCaptureSession?
  private var videoInput: AVCaptureDeviceInput?
  private var videoOutput: AVCaptureVideoDataOutput?
  private var audioInput: AVCaptureDeviceInput?
  private var audioOutput: AVCaptureAudioDataOutput?
  private var photoOutput: AVCapturePhotoOutput?
  private var currentDevice: AVCaptureDevice?
  private var captureProfile: String = "natural"
  private var highResExportEnabled = false
  private var targetMegapixels: Int = 12
  private var constantColorSupported = false
  private var sensorMaxPhotoMegapixels: Double = 12.0
  private var activeFocalStop: CGFloat = 1.0
  private var usingPhysicalPrimeLens = false
  private var isFrontCamera = false
  private var wantsRawCapture = false
  private var latestIsHighDRScene = false
  private var rawPixelFormat: OSType?
  private var baseWideZoomFactor: CGFloat = 1.0
  private var uiZoomFactor: CGFloat = 1.0
  private var activePhotoPortraitWidth: Int = 3024
  private var activePhotoPortraitHeight: Int = 4032
  private var livePhotoEnabled = false
  private var livePhotoAudioInput: AVCaptureDeviceInput?
  private var pendingLivePhotoByUniqueID: [Int64: String] = [:]
  private var multiCamController: TrouvailleMultiCamController?
  private var isDualCameraActive = false

  // Shared lock for videoDataQueue reads of session state
  private let cameraStateLock = NSLock()
  private var sharedCurrentDevice: AVCaptureDevice?
  private var sharedAppleLogActive = false
  private var sharedZoomFactor: Double = 1.0
  private var sharedFrontCamera = false
  private var sharedExposureBias: Float = 0.0
  private var sharedMeteringMode: String = "matrix"
  private var highlightSafeOffset: Float = 0.0
  private var lastHighlightAppliedBias: Float = 0.0
  private var lastHighlightBiasAppliedTime: CFTimeInterval = 0
  private var isManualExposureActive: Bool = false

  private func lockedCurrentDevice() -> AVCaptureDevice? {
    cameraStateLock.lock()
    defer { cameraStateLock.unlock() }
    return sharedCurrentDevice
  }

  private func lockedAppleLogActive() -> Bool {
    cameraStateLock.lock()
    defer { cameraStateLock.unlock() }
    return sharedAppleLogActive
  }
  private var lastEncodedTime: CFTimeInterval = 0
  private var lastTelemetryEmitTime: CFTimeInterval = 0

  // Hardware interactions (iOS 17.2 Volume shutter / iOS 18 Camera Control)
  private var captureEventInteractionObj: AnyObject?
  private var cameraControlsProxy: AnyObject?
  private var thermalObserver: NSObjectProtocol?

  private static func thermalStateName(_ state: ProcessInfo.ThermalState) -> String {
    switch state {
    case .nominal: return "nominal"
    case .fair: return "fair"
    case .serious: return "serious"
    case .critical: return "critical"
    @unknown default: return "nominal"
    }
  }

  // Pre-configured Video Mode state (eliminates mid-Record session mutation)
  private var videoModePrepared = false
  private var videoModeAudioReady = false
  private var videoModeRequestedFps: Int = 24
  private var videoModeAutoMotion180 = false
  private var videoModeAppleLog = false
  private var savedPhotoFormatBeforeLog: AVCaptureDevice.Format?
  private var recordingLockedWhiteBalance = false
  // 10-bit Video Mode YCbCr -> 64RGBAHalf transfer resources (owned on videoDataQueue)
  private var vtTransferSessionObj: AnyObject?
  private var videoHalfPool: CVPixelBufferPool?
  private var videoHalfPoolWidth = 0
  private var videoHalfPoolHeight = 0

  // Native video recording state (writer properties owned exclusively on writerQueue)
  private let recordingStateLock = NSLock()
  private var isRecordingActive = false
  private var isRecordingPaused = false
  private var videoFrameWriteInFlight = false
  private var pendingVideoSnapshotCompletion: ((Result<[String: Any], Error>) -> Void)?
  private var assetWriter: AVAssetWriter?
  private var videoWriterInput: AVAssetWriterInput?
  private var videoWriterAdaptor: AVAssetWriterInputPixelBufferAdaptor?
  private var audioWriterInput: AVAssetWriterInput?
  private var recordingOutputURL: URL?
  private var recordingTargetWidth = 1080
  private var recordingTargetHeight = 1440
  private var recordingTargetFps = 24
  private var recordingMirrored = false
  private var recordingResidualZoom: CGFloat = 1.0
  private var recordingRotationDegrees: Int = 0
  private var recordingCodec: String = "hevc10"
  private var recordingUsesHalfFloatBuffer = false
  private var recordingBakeFilmLook = false
  private var recordingAppleLog = false
  private var recordingHasAudio = false
  private var recordingNeedsSoftwarePacing = false
  private var recordingSessionStarted = false
  private var recordingStartPTS: CMTime = .invalid
  private var recordingPauseOffset: CMTime = .zero
  private var recordingLastRawVideoPTS: CMTime = .invalid
  private var recordingLastAdjustedVideoPTS: CMTime = .invalid
  private var recordingLastAdjustedAudioPTS: CMTime = .invalid
  private var recordingNeedsPauseAdjust = false
  private var recordingWrittenFrames: Int64 = 0
  private let posterLock = NSLock()
  private var recordingPosterDataUrl: String?
  private var recordingPosterPending = false

  // Native video picker call (owned on main queue)
  private var pendingVideoPickCall: CAPPluginCall?

  // Concurrent multi-shot capture queue (max 4 in-flight captures so rapid street bursts never hit CAPTURE_BUSY)
  private static let maxInFlightCaptures = 4
  private final class InFlightCapture {
    let captureId: String
    let call: CAPPluginCall
    var uniqueID: Int64?
    let maxEdge: CGFloat
    let quality: CGFloat
    let cropRect: CGRect?
    let mirror: Bool
    let rotation: Int
    let stockName: String?
    let format: String
    let asyncMask: Bool
    let suppressShutterSound: Bool
    let flashStyle: String
    let livePhoto: Bool
    var expectsLivePhoto: Bool = false
    var wasRawCapture: Bool = false
    var usedConstantColor: Bool = false
    var screenFlashFired: Bool = false
    var lockedFlashExposure: Bool = false
    var isProcessing: Bool = false
    var isFinished: Bool = false
    var expectedFrameCount: Int = 1
    var bracketOffsets: [Float] = [0.0]
    var collectedRawFrames: [(data: Data, evOffset: Float, metadata: [String: Any], flashFired: Bool)] = []

    init(
      captureId: String,
      call: CAPPluginCall,
      maxEdge: CGFloat,
      quality: CGFloat,
      cropRect: CGRect?,
      mirror: Bool,
      rotation: Int,
      stockName: String?,
      format: String,
      asyncMask: Bool,
      suppressShutterSound: Bool,
      flashStyle: String = "film",
      livePhoto: Bool = false
    ) {
      self.captureId = captureId
      self.call = call
      self.maxEdge = maxEdge
      self.quality = quality
      self.cropRect = cropRect
      self.mirror = mirror
      self.rotation = rotation
      self.stockName = stockName
      self.format = format
      self.asyncMask = asyncMask
      self.suppressShutterSound = suppressShutterSound
      self.flashStyle = flashStyle
      self.livePhoto = livePhoto
    }
  }

  private var preFireCaptures: [String: InFlightCapture] = [:]
  private var inFlightCapturesByUniqueID: [Int64: InFlightCapture] = [:]
  private var priorFlashExposureMode: AVCaptureDevice.ExposureMode?
  private var priorFlashWhiteBalanceMode: AVCaptureDevice.WhiteBalanceMode?
  private var lockedFlashExposureCount = 0
  private var isFocusExposureLocked = false
  private var screenFlashView: UIView?
  private weak var flashScreen: UIScreen?
  private var previousBrightness: CGFloat?

  override func load() {
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleSessionInterrupted(_:)),
      name: AVCaptureSession.wasInterruptedNotification,
      object: nil
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleSessionInterruptionEnded(_:)),
      name: AVCaptureSession.interruptionEndedNotification,
      object: nil
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleSubjectAreaDidChange(_:)),
      name: AVCaptureDevice.subjectAreaDidChangeNotification,
      object: nil
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleMemoryWarning(_:)),
      name: UIApplication.didReceiveMemoryWarningNotification,
      object: nil
    )
  }

  @objc private func handleMemoryWarning(_ notification: Notification) {
    processingQueue.async { [weak self] in
      self?.ciContext.clearCaches()
      self?.metalFilmPipeline?.flushTextureCache()
      self?.recordingMetalPipeline?.flushTextureCache()
      self?.multiCamController?.flushCaches()
      CameraFrameBufferStore.shared.purgeMemoryCaches()
    }
  }

  deinit {
    if let obs = thermalObserver {
      NotificationCenter.default.removeObserver(obs)
      thermalObserver = nil
    }
    NotificationCenter.default.removeObserver(self)
  }

  // MARK: - Notifications & Hardware Events

  @objc private func handleSubjectAreaDidChange(_ notification: Notification) {
    sessionQueue.async { [weak self] in
      guard let self, !self.isFocusExposureLocked, let device = self.currentDevice else { return }
      if let notifiedDevice = notification.object as? AVCaptureDevice, notifiedDevice !== device { return }
      do {
        try device.lockForConfiguration()
        let center = CGPoint(x: 0.5, y: 0.5)
        if device.isFocusPointOfInterestSupported {
          device.focusPointOfInterest = center
          if device.isFocusModeSupported(.continuousAutoFocus) {
            device.focusMode = .continuousAutoFocus
          }
        }
        if device.isExposurePointOfInterestSupported {
          device.exposurePointOfInterest = center
          if device.isExposureModeSupported(.continuousAutoExposure) {
            device.exposureMode = .continuousAutoExposure
          }
        }
        device.isSubjectAreaChangeMonitoringEnabled = false
        device.unlockForConfiguration()
      } catch {
        // Best-effort AF/AE center restore when scene changes.
      }
    }
  }

  @objc private func handleSessionInterrupted(_ notification: Notification) {
    sessionQueue.async { [weak self] in
      guard let self, let interruptedSession = notification.object as? AVCaptureSession else { return }
      if let session = self.captureSession, interruptedSession === session {
        self.cancelAllPendingCaptures(reason: "CAMERA_INTERRUPTED")
        self.abortActiveVideoRecordingOnSessionQueue()
        DispatchQueue.main.async {
          self.notifyListeners("cameraInterrupted", data: ["interrupted": true])
        }
        return
      }
      self.previewLock.lock()
      let mc = self.multiCamController
      self.previewLock.unlock()
      if let mc, mc.handleInterruption(started: true, session: interruptedSession) {
        DispatchQueue.main.async {
          self.notifyListeners("cameraInterrupted", data: ["interrupted": true])
        }
      }
    }
  }

  @objc private func handleSessionInterruptionEnded(_ notification: Notification) {
    sessionQueue.async { [weak self] in
      guard let self, let interruptedSession = notification.object as? AVCaptureSession else { return }
      if let session = self.captureSession, interruptedSession === session {
        if !session.isRunning {
          session.startRunning()
        }
        guard session.isRunning else { return }
        DispatchQueue.main.async {
          self.notifyListeners("cameraInterrupted", data: ["interrupted": false])
        }
        return
      }
      self.previewLock.lock()
      let mc = self.multiCamController
      self.previewLock.unlock()
      if let mc, mc.handleInterruption(started: false, session: interruptedSession) {
        DispatchQueue.main.async {
          self.notifyListeners("cameraInterrupted", data: ["interrupted": false])
        }
      }
    }
  }

  private func installHardwareShutterInteractionOnMain() {
    if #available(iOS 17.2, *) {
      guard let webView = bridge?.webView else { return }
      if let existing = captureEventInteractionObj as? UIInteraction {
        webView.removeInteraction(existing)
        captureEventInteractionObj = nil
      }
      let interaction = AVCaptureEventInteraction(
        primary: { [weak self] event in
          self?.handleCaptureEvent(event, isSecondary: false)
        },
        secondary: { [weak self] event in
          self?.handleCaptureEvent(event, isSecondary: true)
        }
      )
      interaction.isEnabled = true
      webView.addInteraction(interaction)
      captureEventInteractionObj = interaction
    }
  }

  private func removeHardwareShutterInteractionOnMain() {
    if #available(iOS 17.2, *) {
      if let existing = captureEventInteractionObj as? UIInteraction,
         let webView = bridge?.webView {
        webView.removeInteraction(existing)
      }
      captureEventInteractionObj = nil
    }
  }

  @available(iOS 17.2, *)
  private func handleCaptureEvent(_ event: AVCaptureEvent, isSecondary: Bool) {
    let phaseStr: String
    switch event.phase {
    case .began:
      phaseStr = "began"
    case .ended:
      phaseStr = "ended"
    case .cancelled:
      phaseStr = "cancelled"
    @unknown default:
      return
    }
    DispatchQueue.main.async { [weak self] in
      self?.notifyListeners("hardwareShutter", data: [
        "source": "volume",
        "phase": phaseStr,
        "isSecondary": isSecondary,
      ])
    }
  }

  fileprivate func emitCameraControlEvent(control: String, value: Double?, fullscreen: Bool?, active: Bool?) {
    var data: [String: Any] = ["control": control]
    if let value { data["value"] = value }
    if let fullscreen { data["fullscreen"] = fullscreen }
    if let active { data["active"] = active }
    DispatchQueue.main.async { [weak self] in
      self?.notifyListeners("cameraControlChanged", data: data)
    }
  }

  private func configureCameraControlsIfSupported(session: AVCaptureSession, device: AVCaptureDevice) {
    if #available(iOS 18.0, *) {
      guard session.supportsControls else { return }
      for existing in session.controls {
        session.removeControl(existing)
      }
      let proxy = TrouvailleCameraControlsProxy(owner: self)
      cameraControlsProxy = proxy
      session.setControlsDelegate(proxy, queue: sessionQueue)

      let zoomSlider = AVCaptureSystemZoomSlider(device: device) { [weak self] zoomFactor in
        guard let self else { return }
        let uiZoom = Double(zoomFactor / max(self.baseWideZoomFactor, 0.01))
        self.uiZoomFactor = CGFloat(uiZoom)
        self.cameraStateLock.lock()
        self.sharedZoomFactor = uiZoom
        self.cameraStateLock.unlock()
        self.emitCameraControlEvent(control: "zoom", value: uiZoom, fullscreen: nil, active: nil)
      }
      if session.canAddControl(zoomSlider) {
        session.addControl(zoomSlider)
      }

      let exposureSlider = AVCaptureSystemExposureBiasSlider(device: device) { [weak self] bias in
        guard let self else { return }
        self.cameraStateLock.lock()
        self.sharedExposureBias = bias
        self.cameraStateLock.unlock()
        self.emitCameraControlEvent(control: "ev", value: Double(bias), fullscreen: nil, active: nil)
      }
      if session.canAddControl(exposureSlider) {
        session.addControl(exposureSlider)
      }
    }
  }

  // MARK: - Session Lifecycle (start / stop)

  @objc func start(_ call: CAPPluginCall) {
    let facing = call.getString("facing") ?? "environment"
    let rawProfile = (call.getString("captureProfile") ?? "natural")
      .trimmingCharacters(in: .whitespacesAndNewlines)
      .lowercased()
    let profile = rawProfile.isEmpty ? "natural" : rawProfile
    let highRes = call.getBool("highResExport") ?? false
    let targetMp = call.getInt("targetMegapixels") ?? (highRes ? 48 : 12)
    let enterVideoMode = call.getBool("videoMode") ?? false
    let withAudio = call.getBool("withAudio") ?? true
    let focalStop = CGFloat(call.getDouble("focalStop") ?? 1.0)

    let status = AVCaptureDevice.authorizationStatus(for: .video)
    if status == .denied || status == .restricted {
      call.reject("CAMERA_DENIED")
      return
    }
    let proceed = {
      self.sessionQueue.async {
        let startSingleSession = {
          self.configureAndStartSession(
            facing: facing,
            captureProfile: profile,
            highResExport: highRes,
            targetMegapixels: targetMp,
            videoMode: enterVideoMode,
            withAudio: withAudio,
            focalStop: focalStop,
            call: call
          )
        }
        self.previewLock.lock()
        let multiCam = self.multiCamController
        self.isDualCameraActive = false
        self.multiCamController = nil
        self.previewLock.unlock()
        if let multiCam {
          multiCam.stop {
            self.sessionQueue.async {
              startSingleSession()
            }
          }
        } else {
          startSingleSession()
        }
      }
    }
    if status == .notDetermined {
      AVCaptureDevice.requestAccess(for: .video) { granted in
        if granted {
          proceed()
        } else {
          call.reject("CAMERA_DENIED")
        }
      }
      return
    }
    proceed()
  }

  @objc func switchCamera(_ call: CAPPluginCall) {
    let facing = call.getString("facing") ?? "environment"
    let requestedHighRes = call.getBool("highResExport")
    let requestedTargetMp = call.getInt("targetMegapixels")
    sessionQueue.async { [weak self] in
      guard let self else {
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      self.recordingStateLock.lock()
      let recordingNow = self.isRecordingActive
      self.recordingStateLock.unlock()
      if recordingNow {
        call.reject("RECORDING_ACTIVE")
        return
      }
      let highRes = requestedHighRes ?? self.highResExportEnabled
      let targetMp = requestedTargetMp ?? (requestedHighRes != nil ? (highRes ? 48 : 12) : self.targetMegapixels)
      guard let session = self.captureSession,
            session.isRunning,
            let oldInput = self.videoInput,
            let pOut = self.photoOutput,
            let vOut = self.videoOutput else {
        self.configureAndStartSession(
          facing: facing,
          captureProfile: self.captureProfile,
          highResExport: highRes,
          targetMegapixels: targetMp,
          videoMode: self.videoModePrepared,
          withAudio: self.videoModeAudioReady,
          focalStop: 1.0,
          call: call
        )
        return
      }

      self.cancelAllPendingCaptures(reason: "CAMERA_RECONFIGURED")
      self.isFocusExposureLocked = false

      let isFront = facing == "user"
      let wantPrime = !isFront && (self.captureProfile == "raw" || self.captureProfile == "superraw")
      guard let newDevice = self.selectCameraDevice(front: isFront, physicalPrime: wantPrime, focalStop: 1.0) else {
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      do {
        let newInput = try AVCaptureDeviceInput(device: newDevice)
        session.beginConfiguration()
        session.removeInput(oldInput)
        guard session.canAddInput(newInput) else {
          if session.canAddInput(oldInput) { session.addInput(oldInput) }
          session.commitConfiguration()
          call.reject("CAMERA_UNAVAILABLE")
          return
        }
        session.addInput(newInput)

        if let conn = vOut.connection(with: .video) {
          if #available(iOS 17.0, *) {
            if conn.isVideoRotationAngleSupported(90) { conn.videoRotationAngle = 90 }
          } else if conn.isVideoOrientationSupported {
            conn.videoOrientation = .portrait
          }
          if conn.isVideoMirroringSupported {
            conn.automaticallyAdjustsVideoMirroring = false
            conn.isVideoMirrored = false
          }
        }

        let isVirtualMultiCam = (newDevice.deviceType == .builtInTripleCamera
          || newDevice.deviceType == .builtInDualWideCamera
          || newDevice.deviceType == .builtInDualCamera)
        self.highResExportEnabled = highRes
        self.targetMegapixels = targetMp
        self.activeFocalStop = 1.0
        self.usingPhysicalPrimeLens = !isFront && !isVirtualMultiCam

        self.configurePhotoOutputCapabilities(pOut: pOut, device: newDevice, profile: self.captureProfile, highRes: highRes, targetMegapixels: targetMp)
        self.configureCameraControlsIfSupported(session: session, device: newDevice)
        session.commitConfiguration()

        let hasVirtualUltraWide = !isFront && (newDevice.deviceType == .builtInTripleCamera || newDevice.deviceType == .builtInDualWideCamera)
        let wideBase: CGFloat = hasVirtualUltraWide
          ? CGFloat(newDevice.virtualDeviceSwitchOverVideoZoomFactors.first?.doubleValue ?? 2.0)
          : 1.0
        self.ensureUltraWideZoomUnblockedIfNeeded(session: session, device: newDevice, pOut: pOut, isFront: isFront, wideBase: wideBase)

        do {
          try newDevice.lockForConfiguration()
          let clampedWide = min(newDevice.maxAvailableVideoZoomFactor, max(newDevice.minAvailableVideoZoomFactor, wideBase))
          newDevice.videoZoomFactor = clampedWide
          if newDevice.isFocusModeSupported(.continuousAutoFocus) {
            newDevice.focusMode = .continuousAutoFocus
          }
          if newDevice.isExposureModeSupported(.continuousAutoExposure) {
            newDevice.exposureMode = .continuousAutoExposure
          }
          if newDevice.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) {
            newDevice.whiteBalanceMode = .continuousAutoWhiteBalance
          }
          if newDevice.isLowLightBoostSupported {
            newDevice.automaticallyEnablesLowLightBoostWhenAvailable = true
          }
          if newDevice.activeFormat.isGlobalToneMappingSupported {
            newDevice.isGlobalToneMappingEnabled = false
          }
          newDevice.unlockForConfiguration()
        } catch {
          // Keep newly attached camera defaults if lock fails.
        }

        self.videoInput = newInput
        self.currentDevice = newDevice
        self.isFrontCamera = isFront
        self.baseWideZoomFactor = wideBase
        self.uiZoomFactor = 1.0

        self.cameraStateLock.lock()
        self.sharedCurrentDevice = newDevice
        self.sharedZoomFactor = 1.0
        self.sharedFrontCamera = isFront
        self.sharedExposureBias = 0.0
        self.highlightSafeOffset = 0.0
        self.lastHighlightAppliedBias = 0.0
        self.isManualExposureActive = false
        self.cameraStateLock.unlock()

        self.videoDataQueue.async { [weak self] in
          self?.smartLightAnalyzer.reset()
        }
        self.updateRawFormatSelection(pOut: pOut, profile: self.captureProfile)
        self.savedPhotoFormatBeforeLog = nil
        if self.videoModePrepared {
          self.applyPreparedVideoModeOnSessionQueue(
            withAudio: self.videoModeAudioReady,
            fps: self.videoModeRequestedFps,
            autoMotion180: self.videoModeAutoMotion180,
            appleLog: self.videoModeAppleLog
          )
        }

        call.resolve(self.buildSessionStartPayload(
          session: session,
          device: newDevice,
          pOut: pOut,
          isFront: isFront,
          wideBase: wideBase
        ))
      } catch {
        call.reject("CAMERA_UNAVAILABLE")
      }
    }
  }

  @objc func setCaptureProfile(_ call: CAPPluginCall) {
    let rawProfile = (call.getString("captureProfile") ?? "natural")
      .trimmingCharacters(in: .whitespacesAndNewlines)
      .lowercased()
    let profile = rawProfile.isEmpty ? "natural" : rawProfile
    let requestedHighRes = call.getBool("highResExport")
    let requestedTargetMp = call.getInt("targetMegapixels")

    sessionQueue.async { [weak self] in
      guard let self else {
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      self.recordingStateLock.lock()
      let recordingNow = self.isRecordingActive
      self.recordingStateLock.unlock()
      if recordingNow {
        call.reject("RECORDING_ACTIVE")
        return
      }
      let highRes = requestedHighRes ?? self.highResExportEnabled
      let targetMp = requestedTargetMp ?? (requestedHighRes != nil ? (highRes ? 48 : 12) : self.targetMegapixels)

      guard let session = self.captureSession,
            session.isRunning,
            let oldInput = self.videoInput,
            let pOut = self.photoOutput,
            let vOut = self.videoOutput,
            let curDev = self.currentDevice else {
        self.captureProfile = profile
        self.highResExportEnabled = highRes
        self.targetMegapixels = targetMp
        call.resolve(["activeCaptureProfile": profile])
        return
      }

      self.cancelAllPendingCaptures(reason: "CAMERA_RECONFIGURED")
      self.isFocusExposureLocked = false

      let isFront = self.isFrontCamera
      let wantPrime = !isFront && (profile == "raw" || profile == "superraw")
      let targetDevice = self.selectCameraDevice(front: isFront, physicalPrime: wantPrime, focalStop: 1.0) ?? curDev
      let needsInputSwap = targetDevice.uniqueID != curDev.uniqueID

      do {
        var activeDev = curDev
        var activeInput = oldInput
        let candidateInput: AVCaptureDeviceInput? = needsInputSwap ? try AVCaptureDeviceInput(device: targetDevice) : nil
        session.beginConfiguration()
        if let newInput = candidateInput {
          session.removeInput(oldInput)
          if session.canAddInput(newInput) {
            session.addInput(newInput)
            activeDev = targetDevice
            activeInput = newInput
          } else {
            if session.canAddInput(oldInput) { session.addInput(oldInput) }
          }
        }

        if let conn = vOut.connection(with: .video) {
          if #available(iOS 17.0, *) {
            if conn.isVideoRotationAngleSupported(90) { conn.videoRotationAngle = 90 }
          } else if conn.isVideoOrientationSupported {
            conn.videoOrientation = .portrait
          }
          if conn.isVideoMirroringSupported {
            conn.automaticallyAdjustsVideoMirroring = false
            conn.isVideoMirrored = false
          }
        }

        let isVirtualMultiCam = (activeDev.deviceType == .builtInTripleCamera
          || activeDev.deviceType == .builtInDualWideCamera
          || activeDev.deviceType == .builtInDualCamera)
        self.captureProfile = profile
        self.highResExportEnabled = highRes
        self.targetMegapixels = targetMp
        self.activeFocalStop = 1.0
        self.usingPhysicalPrimeLens = !isFront && !isVirtualMultiCam

        self.configurePhotoOutputCapabilities(pOut: pOut, device: activeDev, profile: profile, highRes: highRes, targetMegapixels: targetMp)
        self.configureCameraControlsIfSupported(session: session, device: activeDev)
        session.commitConfiguration()

        let hasVirtualUltraWide = !isFront && (activeDev.deviceType == .builtInTripleCamera || activeDev.deviceType == .builtInDualWideCamera)
        let wideBase: CGFloat = hasVirtualUltraWide
          ? CGFloat(activeDev.virtualDeviceSwitchOverVideoZoomFactors.first?.doubleValue ?? 2.0)
          : 1.0
        self.ensureUltraWideZoomUnblockedIfNeeded(session: session, device: activeDev, pOut: pOut, isFront: isFront, wideBase: wideBase)

        do {
          try activeDev.lockForConfiguration()
          let clampedWide = min(activeDev.maxAvailableVideoZoomFactor, max(activeDev.minAvailableVideoZoomFactor, wideBase))
          activeDev.videoZoomFactor = clampedWide
          if activeDev.isFocusModeSupported(.continuousAutoFocus) {
            activeDev.focusMode = .continuousAutoFocus
          }
          if activeDev.isExposureModeSupported(.continuousAutoExposure) {
            activeDev.exposureMode = .continuousAutoExposure
          }
          if activeDev.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) {
            activeDev.whiteBalanceMode = .continuousAutoWhiteBalance
          }
          if activeDev.isLowLightBoostSupported {
            activeDev.automaticallyEnablesLowLightBoostWhenAvailable = true
          }
          if activeDev.activeFormat.isGlobalToneMappingSupported {
            activeDev.isGlobalToneMappingEnabled = false
          }
          activeDev.unlockForConfiguration()
        } catch {
          // Keep existing device defaults if lock fails.
        }

        self.videoInput = activeInput
        self.currentDevice = activeDev
        self.baseWideZoomFactor = wideBase
        self.uiZoomFactor = self.usingPhysicalPrimeLens ? self.nativeStopForPhysicalDevice(activeDev) : 1.0

        self.cameraStateLock.lock()
        self.sharedCurrentDevice = activeDev
        self.sharedZoomFactor = Double(self.uiZoomFactor)
        self.sharedFrontCamera = isFront
        self.sharedExposureBias = 0.0
        self.highlightSafeOffset = 0.0
        self.lastHighlightAppliedBias = 0.0
        self.isManualExposureActive = false
        self.cameraStateLock.unlock()

        self.videoDataQueue.async { [weak self] in
          self?.smartLightAnalyzer.reset()
        }
        self.metalFilmPipeline?.flushTextureCache()
        self.updateRawFormatSelection(pOut: pOut, profile: profile)
        self.savedPhotoFormatBeforeLog = nil
        if self.videoModePrepared {
          self.applyPreparedVideoModeOnSessionQueue(
            withAudio: self.videoModeAudioReady,
            fps: self.videoModeRequestedFps,
            autoMotion180: self.videoModeAutoMotion180,
            appleLog: self.videoModeAppleLog
          )
        }

        call.resolve(self.buildSessionStartPayload(
          session: session,
          device: activeDev,
          pOut: pOut,
          isFront: isFront,
          wideBase: wideBase
        ))
      } catch {
        call.reject("CAMERA_UNAVAILABLE")
      }
    }
  }

  @objc func requestAppReview(_ call: CAPPluginCall) {
    Task { @MainActor in
      let scene = UIApplication.shared.connectedScenes
        .compactMap { $0 as? UIWindowScene }
        .first { $0.activationState == .foregroundActive }
        ?? UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
      guard let windowScene = scene else {
        call.resolve(["requested": false])
        return
      }
      if #available(iOS 16.0, *) {
        AppStore.requestReview(in: windowScene)
      } else {
        SKStoreReviewController.requestReview(in: windowScene)
      }
      call.resolve(["requested": true])
    }
  }

  @objc func requestCameraPermission(_ call: CAPPluginCall) {
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized:
      call.resolve(["status": "granted"])
    case .denied:
      call.resolve(["status": "denied"])
    case .restricted:
      call.resolve(["status": "restricted"])
    case .notDetermined:
      AVCaptureDevice.requestAccess(for: .video) { granted in
        call.resolve(["status": granted ? "granted" : "denied"])
      }
    @unknown default:
      call.resolve(["status": "denied"])
    }
  }

  @objc func drainPendingDiagnostics(_ call: CAPPluginCall) {
    if #available(iOS 14.0, *) {
      call.resolve(["items": TrouvailleMetricsReporter.shared.drainPendingDiagnostics()])
    } else {
      call.resolve(["items": []])
    }
  }

  @objc func stop(_ call: CAPPluginCall) {
    sessionQueue.async { [weak self] in
      guard let self else {
        call.resolve()
        return
      }
      self.cancelAllPendingCaptures(reason: "CAMERA_STOPPED")
      self.abortActiveVideoRecordingOnSessionQueue()
      self.teardownPreparedVideoModeOnSessionQueue()
      if let multiCam = self.multiCamController {
        self.isDualCameraActive = false
        self.multiCamController = nil
        multiCam.stop()
      }
      self.isFocusExposureLocked = false
      self.stopMotionTracking()
      self.captureSession?.stopRunning()
      self.captureSession = nil
      self.videoInput = nil
      self.videoOutput = nil
      self.audioInput = nil
      self.audioOutput = nil
      self.livePhotoAudioInput = nil
      self.pendingLivePhotoByUniqueID.removeAll()
      self.photoOutput = nil
      self.currentDevice = nil
      self.cameraControlsProxy = nil
      self.previewLock.lock()
      self.previewHalation = 0.0
      self.previewBloom = 0.0
      self.previewGrain = 0.0
      self.previewGateWeave = false
      self.previewShutterFlicker = false
      self.previewFocusPeaking = false
      self.previewCcdMode = false
      self.previewWideColor = false
      self.previewTonePad = .zero
      self.previewLock.unlock()
      self.cameraStateLock.lock()
      self.sharedCurrentDevice = nil
      self.sharedAppleLogActive = false
      self.sharedExposureBias = 0.0
      self.highlightSafeOffset = 0.0
      self.lastHighlightAppliedBias = 0.0
      self.isManualExposureActive = false
      self.cameraStateLock.unlock()
      self.videoModeAppleLog = false
      self.savedPhotoFormatBeforeLog = nil
      self.videoDataQueue.async { [weak self] in
        guard let self else { return }
        self.smartLightAnalyzer.reset()
        if #available(iOS 16.0, *), let obj = self.vtTransferSessionObj {
          let s = obj as! VTPixelTransferSession
          VTPixelTransferSessionInvalidate(s)
          self.vtTransferSessionObj = nil
        } else {
          self.vtTransferSessionObj = nil
        }
        self.videoHalfPool = nil
        self.videoHalfPoolWidth = 0
        self.videoHalfPoolHeight = 0
      }
      self.sessionGeneration += 1
      let stopGen = self.sessionGeneration
      CameraFrameBufferStore.shared.resetFrames()
      self.metalFilmPipeline?.releaseIntermediatePool()
      self.recordingMetalPipeline?.releaseIntermediatePool()
      self.processingQueue.async { [weak self] in
        self?.ciContext.clearCaches()
      }
      DispatchQueue.main.async {
        if let obs = self.thermalObserver {
          NotificationCenter.default.removeObserver(obs)
          self.thermalObserver = nil
        }
        self.removeHardwareShutterInteractionOnMain()
        self.previewLock.lock()
        let shouldTeardown = (self.latestStartedSessionGen <= stopGen)
        self.previewLock.unlock()
        if shouldTeardown {
          self.teardownNativePreview()
        }
      }
      call.resolve()
    }
  }

  // MARK: - Native 60fps Metal Viewfinder & Look Configuration

  private func teardownNativePreview() {
    previewLock.lock()
    previewLayer = nil
    previewPixelSize = .zero
    previewLock.unlock()

    nativePreviewView?.removeFromSuperview()
    nativePreviewView = nil

    if let webView = bridge?.webView {
      let darkBg = UIColor(red: 11.0 / 255.0, green: 11.0 / 255.0, blue: 12.0 / 255.0, alpha: 1.0)
      webView.isOpaque = true
      webView.backgroundColor = darkBg
      webView.scrollView.backgroundColor = darkBg
    }
  }

  @objc func setNativePreview(_ call: CAPPluginCall) {
    let enabled = call.getBool("enabled") ?? false
    let x = CGFloat(call.getDouble("x") ?? 0)
    let y = CGFloat(call.getDouble("y") ?? 0)
    let width = CGFloat(call.getDouble("width") ?? 0)
    let height = CGFloat(call.getDouble("height") ?? 0)
    let mirror = call.getBool("mirror") ?? false
    let zoom = CGFloat(max(1.0, call.getDouble("zoom") ?? 1.0))

    DispatchQueue.main.async { [weak self] in
      guard let self else {
        call.resolve(["active": false])
        return
      }
      if !enabled {
        self.teardownNativePreview()
        call.resolve(["active": false])
        return
      }
      guard let device = self.metalDevice,
            self.metalQueue != nil,
            (self.metalFilmPipeline != nil || self.metalCIContext != nil),
            let webView = self.bridge?.webView,
            let host = webView.superview else {
        call.reject("NATIVE_PREVIEW_UNAVAILABLE")
        return
      }
      let useUnifiedMetal = (self.metalFilmPipeline != nil)
      let view: MetalPreviewView
      if let existing = self.nativePreviewView {
        view = existing
        if view.superview !== host {
          view.removeFromSuperview()
          host.insertSubview(view, belowSubview: webView)
        }
      } else {
        let v = MetalPreviewView(frame: .zero)
        v.isUserInteractionEnabled = false
        v.backgroundColor = .black
        v.metalLayer.device = device
        v.metalLayer.pixelFormat = useUnifiedMetal ? .rgba16Float : .bgra8Unorm
        if let p3 = CGColorSpace(name: CGColorSpace.displayP3) {
          v.metalLayer.colorspace = p3
        }
        if #available(iOS 16.0, *) {
          v.metalLayer.wantsExtendedDynamicRangeContent = false
        }
        v.metalLayer.framebufferOnly = false
        v.metalLayer.contentsScale = UIScreen.main.scale
        host.insertSubview(v, belowSubview: webView)
        self.nativePreviewView = v
        view = v
      }

      let targetRect = CGRect(x: x, y: y, width: max(1, width), height: max(1, height))
      let frameInHost = webView.convert(targetRect, to: host)
      let scale = webView.window?.screen.scale ?? UIScreen.main.scale
      view.frame = frameInHost
      view.metalLayer.contentsScale = scale
      let pixelSize = CGSize(
        width: max(1, round(frameInHost.width * scale)),
        height: max(1, round(frameInHost.height * scale))
      )
      view.metalLayer.drawableSize = pixelSize

      webView.isOpaque = false
      webView.backgroundColor = .clear
      webView.scrollView.backgroundColor = .clear

      self.previewLock.lock()
      self.previewLayer = view.metalLayer
      self.previewPixelSize = pixelSize
      self.previewMirror = mirror
      self.previewZoom = zoom
      let mc = self.multiCamController
      self.previewLock.unlock()
      mc?.updatePreviewLayer(view.metalLayer, pixelSize: pixelSize)

      call.resolve(["active": true, "metalPipeline": useUnifiedMetal])
    }
  }

  @objc func setNativePreviewLook(_ call: CAPPluginCall) {
    let cubeBase64 = call.getString("cubeBase64") ?? ""
    let vignette = max(0.0, min(1.0, call.getDouble("vignette") ?? 0.0))
    let optHalation = call.getDouble("halation")
    let optBloom = call.getDouble("bloom")
    let optGrain = call.getDouble("grain")
    let optSoften = call.getDouble("preGrainSoften")
    let optOrganicClarity = call.getDouble("organicClarity")
    let optSmartLightEnabled = call.getBool("smartLightEnabled")
    let optSmartLightScale = call.getDouble("smartLightScale")
    let optWideColor = call.getBool("wideColor")

    processingQueue.async { [weak self] in
      guard let self else {
        call.resolve()
        return
      }
      guard let raw = Data(base64Encoded: cubeBase64, options: .ignoreUnknownCharacters),
            (raw.count == 33 * 33 * 33 * 4 || raw.count == 64 * 64 * 64 * 4) else {
        call.reject("BAD_CUBE")
        return
      }

      // Build unified Metal 3D LUT texture when Metal pipeline is available.
      let metalLut = self.metalFilmPipeline?.makeLutTexture(fromCubeBase64: cubeBase64)

      // Also keep CoreImage 33^3 float cube for graceful fallback if Metal is unavailable.
      var ciCubeData: Data?
      if raw.count == 33 * 33 * 33 * 4 {
        let size = 33
        var floats = [Float](repeating: 0, count: size * size * size * 4)
        raw.withUnsafeBytes { buf in
          guard let src = buf.bindMemory(to: UInt8.self).baseAddress else { return }
          let inv255: Float = 1.0 / 255.0
          for b in 0..<size {
            for g in 0..<size {
              for r in 0..<size {
                let srcIdx = ((g * size + b) * size + r) * 4
                let dstIdx = ((b * size + g) * size + r) * 4
                floats[dstIdx] = Float(src[srcIdx]) * inv255
                floats[dstIdx + 1] = Float(src[srcIdx + 1]) * inv255
                floats[dstIdx + 2] = Float(src[srcIdx + 2]) * inv255
                floats[dstIdx + 3] = 1.0
              }
            }
          }
        }
        ciCubeData = floats.withUnsafeBufferPointer { Data(buffer: $0) }
      }

      self.previewLock.lock()
      if let metalLut {
        self.previewLutTexture = metalLut.texture
        self.previewLutSize = metalLut.size
      }
      if let ciCubeData {
        self.previewCube = ciCubeData
      }
      self.previewVignette = vignette
      if let optHalation { self.previewHalation = max(0.0, min(1.0, optHalation)) }
      if let optBloom { self.previewBloom = max(0.0, min(1.0, optBloom)) }
      if let optGrain { self.previewGrain = max(0.0, min(1.0, optGrain)) }
      if let optSoften { self.previewPreGrainSoften = max(0.0, min(1.0, optSoften)) }
      if let optOrganicClarity { self.previewOrganicClarity = max(0.0, min(0.45, optOrganicClarity)) }
      if let optSmartLightEnabled { self.previewSmartLightEnabled = optSmartLightEnabled }
      if let optSmartLightScale { self.previewSmartLightScale = Float(max(0.0, min(1.0, optSmartLightScale))) }
      if let optWideColor { self.previewWideColor = optWideColor }
      let mc = self.multiCamController
      let mcLut = self.previewLutTexture
      let mcLutSize = self.previewLutSize
      let mcVig = Float(self.previewVignette)
      let mcWide = self.previewWideColor
      self.previewLock.unlock()
      mc?.updateLook(lutTexture: mcLut, lutSize: mcLutSize, vignette: mcVig, wideColor: mcWide)
      call.resolve()
    }
  }

  @objc func setNativeTonePad(_ call: CAPPluginCall) {
    let tone = Float(max(-100.0, min(100.0, call.getDouble("tone") ?? 0.0)))
    let warmth = Float(max(-100.0, min(100.0, call.getDouble("warmth") ?? 0.0)))
    let palette = Float(max(-50.0, min(50.0, call.getDouble("palette") ?? 0.0)))
    let tp = SIMD4<Float>(tone, warmth, palette, 0.0)
    previewLock.lock()
    previewTonePad = tp
    let mc = multiCamController
    previewLock.unlock()
    mc?.updateTonePad(tp)
    call.resolve()
  }

  // MARK: - Dual Camera Vlog Mode (AVCaptureMultiCamSession)

  @objc func startDualCamera(_ call: CAPPluginCall) {
    guard AVCaptureMultiCamSession.isMultiCamSupported else {
      call.reject("MULTICAM_UNSUPPORTED")
      return
    }
    let layout = call.getString("layout") ?? "square"
    let pipX = call.getDouble("pipX").map { Float($0) }
    let pipY = call.getDouble("pipY").map { Float($0) }
    let swapped = call.getBool("swapped") ?? false

    let status = AVCaptureDevice.authorizationStatus(for: .video)
    if status == .denied || status == .restricted {
      call.reject("CAMERA_DENIED")
      return
    }

    let proceed: () -> Void = { [weak self] in
      guard let self else {
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      self.sessionQueue.async { [weak self] in
        guard let self else {
          call.reject("CAMERA_UNAVAILABLE")
          return
        }
        guard let pipeline = self.metalFilmPipeline,
              let mc = TrouvailleMultiCamController(
                device: pipeline.device,
                commandQueue: pipeline.commandQueue,
                fallbackLutTexture: pipeline.fallbackLutTexture
              ) else {
          call.reject("MULTICAM_METAL_UNAVAILABLE")
          return
        }

        // Tear down single-cam AVCaptureSession cleanly while keeping nativePreviewView alive.
        self.cancelAllPendingCaptures(reason: "SWITCHING_TO_DUAL")
        self.abortActiveVideoRecordingOnSessionQueue()
        self.teardownPreparedVideoModeOnSessionQueue()
        self.stopMotionTracking()
        self.captureSession?.stopRunning()
        self.captureSession = nil
        self.videoInput = nil
        self.videoOutput = nil
        self.audioInput = nil
        self.audioOutput = nil
        self.livePhotoAudioInput = nil
        self.pendingLivePhotoByUniqueID.removeAll()
        self.photoOutput = nil
        self.currentDevice = nil
        self.cameraControlsProxy = nil
        self.cameraStateLock.lock()
        self.sharedCurrentDevice = nil
        self.cameraStateLock.unlock()

        if let prevMc = self.multiCamController {
          prevMc.stop()
        }

        self.previewLock.lock()
        let layer = self.previewLayer
        let pixSize = self.previewPixelSize
        let lutTex = self.previewLutTexture
        let lutSz = self.previewLutSize
        let vig = Float(self.previewVignette)
        let wide = self.previewWideColor
        let tp = self.previewTonePad
        self.multiCamController = mc
        self.isDualCameraActive = true
        self.previewLock.unlock()

        mc.updatePreviewLayer(layer, pixelSize: pixSize)
        mc.updateLook(lutTexture: lutTex, lutSize: lutSz, vignette: vig, wideColor: wide)
        mc.updateTonePad(tp)

        mc.start(layout: layout, pipX: pipX, pipY: pipY, swapped: swapped) { [weak self] result in
          switch result {
          case .success(let payload):
            DispatchQueue.main.async { [weak self] in
              self?.installThermalObserverOnMain()
            }
            call.resolve(payload)
          case .failure(let error):
            self?.sessionQueue.async {
              self?.previewLock.lock()
              self?.isDualCameraActive = false
              self?.multiCamController = nil
              self?.previewLock.unlock()
            }
            call.reject(error.localizedDescription)
          }
        }
      }
    }

    let runStart = {
      if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
        AVCaptureDevice.requestAccess(for: .audio) { _ in
          proceed()
        }
      } else {
        proceed()
      }
    }

    if status == .notDetermined {
      AVCaptureDevice.requestAccess(for: .video) { granted in
        if granted {
          runStart()
        } else {
          call.reject("CAMERA_DENIED")
        }
      }
      return
    }
    runStart()
  }

  @objc func stopDualCamera(_ call: CAPPluginCall) {
    sessionQueue.async { [weak self] in
      guard let self else {
        call.resolve(["stopped": true])
        return
      }
      self.previewLock.lock()
      let mc = self.multiCamController
      self.multiCamController = nil
      self.isDualCameraActive = false
      self.previewLock.unlock()
      if let mc {
        mc.stop {
          call.resolve(["stopped": true])
        }
      } else {
        call.resolve(["stopped": true])
      }
    }
  }

  @objc func setDualCameraConfig(_ call: CAPPluginCall) {
    let layout = call.getString("layout")
    let pipX = call.getDouble("pipX").map { Float($0) }
    let pipY = call.getDouble("pipY").map { Float($0) }
    let swapped = call.getBool("swapped")
    let dragging = call.getBool("dragging")
    previewLock.lock()
    let mc = multiCamController
    previewLock.unlock()
    mc?.updateConfig(layout: layout, pipX: pipX, pipY: pipY, swapped: swapped, dragging: dragging)
    call.resolve(["updated": mc != nil])
  }

  @objc func startDualRecording(_ call: CAPPluginCall) {
    let withAudio = call.getBool("withAudio") ?? true
    previewLock.lock()
    let mc = multiCamController
    previewLock.unlock()
    guard let mc else {
      call.reject("DUAL_CAMERA_NOT_ACTIVE")
      return
    }
    mc.startRecording(withAudio: withAudio) { result in
      switch result {
      case .success(let payload):
        call.resolve(payload)
      case .failure(let error):
        call.reject(error.localizedDescription)
      }
    }
  }

  @objc func stopDualRecording(_ call: CAPPluginCall) {
    previewLock.lock()
    let mc = multiCamController
    previewLock.unlock()
    guard let mc else {
      call.reject("DUAL_CAMERA_NOT_ACTIVE")
      return
    }
    mc.stopRecording { [weak self] result in
      switch result {
      case .success(let info):
        guard let self, let fileURL = info["fileURL"] as? URL else {
          call.reject("DUAL_RECORDING_FAILED")
          return
        }
        let webPath = self.bridge?.portablePath(fromLocalURL: fileURL)?.absoluteString ?? fileURL.absoluteString
        call.resolve([
          "filePath": info["filePath"] as? String ?? fileURL.path,
          "webPath": webPath,
          "posterDataUrl": info["posterDataUrl"] as? String ?? "",
          "durationSec": info["durationSec"] as? Double ?? 0.0,
          "width": info["width"] as? Int ?? 1080,
          "height": info["height"] as? Int ?? 1920,
          "fps": info["fps"] as? Int ?? 30,
          "hasAudio": info["hasAudio"] as? Bool ?? false,
          "codec": info["codec"] as? String ?? "hevc",
        ])
      case .failure(let error):
        call.reject(error.localizedDescription)
      }
    }
  }

  @objc func setVideoEffects(_ call: CAPPluginCall) {
    let halation = call.getDouble("halation")
    let bloom = call.getDouble("bloom")
    let grain = call.getDouble("grain")
    let gateWeave = call.getBool("gateWeave")
    let shutterFlicker = call.getBool("shutterFlicker")
    let focusPeaking = call.getBool("focusPeaking")
    let focusPeakingThreshold = call.getDouble("focusPeakingThreshold")
    let preGrainSoften = call.getDouble("preGrainSoften")
    let ccdMode = call.getBool("ccdMode")

    previewLock.lock()
    if let halation { previewHalation = max(0.0, min(1.0, halation)) }
    if let bloom { previewBloom = max(0.0, min(1.0, bloom)) }
    if let grain { previewGrain = max(0.0, min(1.0, grain)) }
    if let gateWeave { previewGateWeave = gateWeave }
    if let shutterFlicker { previewShutterFlicker = shutterFlicker }
    if let focusPeaking { previewFocusPeaking = focusPeaking }
    if let focusPeakingThreshold { previewFocusPeakingThreshold = max(0.05, min(0.8, focusPeakingThreshold)) }
    if let preGrainSoften { previewPreGrainSoften = max(0.0, min(1.0, preGrainSoften)) }
    if let ccdMode { previewCcdMode = ccdMode }
    previewLock.unlock()

    call.resolve()
  }

  // MARK: - CoreMotion Orientation & Horizon Telemetry

  private func startMotionTracking() {
    gravityLock.lock()
    latestGravity = CMAcceleration(x: 0, y: -1, z: 0)
    lastOrientationEmitTime = 0
    lastEmittedRotation = 0
    lastEmittedRollDeg = 0
    gravityLock.unlock()

    let handleGravity: (CMAcceleration) -> Void = { [weak self] g in
      guard let self else { return }
      let now = CACurrentMediaTime()
      let rotation = Self.snappedRotationDegrees(from: g)
      let rollDeg = atan2(g.x, -g.y) * 180.0 / .pi
      let pitchDeg = atan2(g.z, hypot(g.x, g.y)) * 180.0 / .pi

      self.gravityLock.lock()
      self.latestGravity = g
      let shouldEmit = (now - self.lastOrientationEmitTime) >= 0.066
        && (rotation != self.lastEmittedRotation || abs(rollDeg - self.lastEmittedRollDeg) >= 0.5)
      if shouldEmit {
        self.lastOrientationEmitTime = now
        self.lastEmittedRotation = rotation
        self.lastEmittedRollDeg = rollDeg
      }
      self.gravityLock.unlock()

      if shouldEmit {
        DispatchQueue.main.async { [weak self] in
          self?.notifyListeners("deviceOrientation", data: [
            "rotation": rotation,
            "rollDeg": (rollDeg * 10.0).rounded() / 10.0,
            "pitchDeg": (pitchDeg * 10.0).rounded() / 10.0,
          ])
        }
      }
    }

    if motionManager.isDeviceMotionAvailable {
      motionManager.deviceMotionUpdateInterval = 0.05
      motionManager.startDeviceMotionUpdates(to: motionQueue) { motion, _ in
        guard let g = motion?.gravity else { return }
        handleGravity(g)
      }
    } else if motionManager.isAccelerometerAvailable {
      motionManager.accelerometerUpdateInterval = 0.05
      motionManager.startAccelerometerUpdates(to: motionQueue) { data, _ in
        guard let a = data?.acceleration else { return }
        handleGravity(a)
      }
    }
  }

  private func stopMotionTracking() {
    motionManager.stopDeviceMotionUpdates()
    motionManager.stopAccelerometerUpdates()
  }

  private static func snappedRotationDegrees(from g: CMAcceleration) -> Int {
    if g.x < -0.7 { return 90 }
    if g.x > 0.7 { return 270 }
    if g.y > 0.7 { return 180 }
    return 0
  }

  private func currentCaptureRotationDegrees() -> Int {
    gravityLock.lock()
    let g = latestGravity
    gravityLock.unlock()
    return Self.snappedRotationDegrees(from: g)
  }

  // MARK: - Hardware Lens, Zoom, Focus, WB, Exposure & Focus Peaking

  private func computeFocalLength35mm(for device: AVCaptureDevice, uiZoom: Double) -> Double {
    let fovDeg = Double(device.activeFormat.videoFieldOfView)
    let base35mm: Double
    if fovDeg > 5.0 && fovDeg < 150.0 {
      let fovRad = fovDeg * .pi / 180.0
      base35mm = 36.0 / (2.0 * tan(fovRad * 0.5))
    } else {
      switch device.deviceType {
      case .builtInUltraWideCamera: base35mm = 13.0
      case .builtInTelephotoCamera: base35mm = 77.0
      default: base35mm = 24.0
      }
    }
    if usingPhysicalPrimeLens {
      return (base35mm * Double(max(1.0, device.videoZoomFactor))).rounded()
    }
    // Virtual multi-cam FOV is measured at min zoom (ultra-wide on triple/dualWide); scale by current hardware zoomFactor.
    return (base35mm * Double(max(1.0, device.videoZoomFactor))).rounded()
  }

  private func emitTelemetryIfDue(device: AVCaptureDevice) {
    let now = CACurrentMediaTime()
    cameraStateLock.lock()
    let due = (now - lastTelemetryEmitTime) >= 0.25
    let zoom = sharedZoomFactor
    if due { lastTelemetryEmitTime = now }
    cameraStateLock.unlock()
    guard due else { return }

    let iso = Double(device.iso)
    let durationSec = CMTimeGetSeconds(device.exposureDuration)
    let safeDur = durationSec.isFinite && durationSec > 0 ? durationSec : (1.0 / 60.0)
    let focal35 = computeFocalLength35mm(for: device, uiZoom: zoom)
    let lensPos = Double(device.lensPosition)
    let evBias = Double(device.exposureTargetBias)

    var kelvin = 5200.0
    let gains = device.deviceWhiteBalanceGains
    let maxGain = max(1.0, device.maxWhiteBalanceGain)
    let safeGains = AVCaptureDevice.WhiteBalanceGains(
      redGain: max(1.0, min(maxGain, gains.redGain)),
      greenGain: max(1.0, min(maxGain, gains.greenGain)),
      blueGain: max(1.0, min(maxGain, gains.blueGain))
    )
    let tt = device.temperatureAndTintValues(for: safeGains)
    if tt.temperature.isFinite {
      kelvin = Double(tt.temperature.rounded())
    }

    DispatchQueue.main.async { [weak self] in
      self?.notifyListeners("cameraTelemetry", data: [
        "iso": iso.rounded(),
        "exposureDurationSec": safeDur,
        "focalLength35mm": focal35,
        "lensPosition": (lensPos * 1000.0).rounded() / 1000.0,
        "zoom": (zoom * 100.0).rounded() / 100.0,
        "evBias": (evBias * 100.0).rounded() / 100.0,
        "kelvin": kelvin,
      ])
    }
  }

  @objc func setZoom(_ call: CAPPluginCall) {
    let requested = CGFloat(call.getDouble("zoom") ?? 1.0)
    let smooth = call.getBool("smooth") ?? false
    let rate = Float(max(1.0, min(32.0, call.getDouble("rate") ?? 8.0)))
    let rebindPrimeLens = call.getBool("rebindPrimeLens") ?? false

    sessionQueue.async { [weak self] in
      guard let self, let session = self.captureSession, let currentDev = self.currentDevice else {
        call.reject("CAMERA_UNAVAILABLE")
        return
      }

      // Optional physical-lens rebinding at prime stops (0.5x, 1x, 2x/3x/5x) to keep true Bayer SuperRAW active!
      if rebindPrimeLens && !self.isFrontCamera && (self.captureProfile == "raw" || self.captureProfile == "superraw") {
        let desiredType = self.preferredPhysicalDeviceType(forFocalStop: requested)
        if currentDev.deviceType != desiredType,
           let nextDev = AVCaptureDevice.default(desiredType, for: .video, position: .back) {
          self.swapPhysicalDeviceOnSessionQueue(session: session, to: nextDev, focalStop: requested)
        }
      }

      guard let device = self.currentDevice else {
        call.reject("CAMERA_UNAVAILABLE")
        return
      }

      let targetFactor: CGFloat
      if self.usingPhysicalPrimeLens {
        // Compute optical zoom relative to this physical lens's native stop.
        let lensStop = self.nativeStopForPhysicalDevice(device)
        targetFactor = max(1.0, requested / max(0.25, lensStop))
      } else {
        targetFactor = requested * self.baseWideZoomFactor
      }

      let maxAllowed = min(device.maxAvailableVideoZoomFactor, (self.usingPhysicalPrimeLens ? 5.0 : 5.0 * self.baseWideZoomFactor))
      let clamped = min(maxAllowed, max(device.minAvailableVideoZoomFactor, targetFactor))

      do {
        try device.lockForConfiguration()
        if device.isRampingVideoZoom {
          device.cancelVideoZoomRamp()
        }
        if smooth {
          device.ramp(toVideoZoomFactor: clamped, withRate: rate)
        } else {
          device.videoZoomFactor = clamped
        }
        device.unlockForConfiguration()

        let nextUiZoom: CGFloat
        if self.usingPhysicalPrimeLens {
          nextUiZoom = clamped * self.nativeStopForPhysicalDevice(device)
        } else {
          nextUiZoom = clamped / max(self.baseWideZoomFactor, 0.01)
        }
        self.uiZoomFactor = nextUiZoom
        self.cameraStateLock.lock()
        self.sharedZoomFactor = Double(nextUiZoom)
        self.cameraStateLock.unlock()

        let rawTypes = self.photoOutput?.availableRawPhotoPixelFormatTypes ?? []
        let bayerAvail = rawTypes.contains { AVCapturePhotoOutput.isBayerRAWPixelFormat($0) }
        let proRawAvail = (self.photoOutput?.isAppleProRAWSupported ?? false)
          || rawTypes.contains { AVCapturePhotoOutput.isAppleProRAWPixelFormat($0) }
        call.resolve([
          "zoom": Double(nextUiZoom),
          "lensFocalLength35mm": self.computeFocalLength35mm(for: device, uiZoom: Double(nextUiZoom)),
          "rawAvailable": bayerAvail || proRawAvail,
          "bayerRawAvailable": bayerAvail,
        ])
      } catch {
        call.reject("Couldn’t update camera zoom.")
      }
    }
  }

  private func preferredPhysicalDeviceType(forFocalStop stop: CGFloat) -> AVCaptureDevice.DeviceType {
    if stop <= 0.65 {
      if AVCaptureDevice.default(.builtInUltraWideCamera, for: .video, position: .back) != nil {
        return .builtInUltraWideCamera
      }
    } else if stop >= 2.5 {
      if let tele = AVCaptureDevice.default(.builtInTelephotoCamera, for: .video, position: .back) {
        let teleStop = nativeStopForPhysicalDevice(tele)
        if stop >= teleStop - 0.5 {
          return .builtInTelephotoCamera
        }
      }
    }
    return .builtInWideAngleCamera
  }

  private func nativeStopForPhysicalDevice(_ device: AVCaptureDevice) -> CGFloat {
    switch device.deviceType {
    case .builtInUltraWideCamera: return 0.5
    case .builtInTelephotoCamera:
      let fovDeg = Double(device.activeFormat.videoFieldOfView)
      if fovDeg > 5.0 {
        let eq = 36.0 / (2.0 * tan((fovDeg * .pi / 180.0) * 0.5))
        return CGFloat(max(2.0, (eq / 24.0).rounded()))
      }
      return 3.0
    default: return 1.0
    }
  }

  private func swapPhysicalDeviceOnSessionQueue(session: AVCaptureSession, to newDevice: AVCaptureDevice, focalStop: CGFloat) {
    guard let pOut = photoOutput, let oldInput = videoInput else { return }
    do {
      let newInput = try AVCaptureDeviceInput(device: newDevice)
      session.beginConfiguration()
      session.removeInput(oldInput)
      if session.canAddInput(newInput) {
        session.addInput(newInput)
        videoInput = newInput
        currentDevice = newDevice
        cameraStateLock.lock()
        sharedCurrentDevice = newDevice
        cameraStateLock.unlock()
        activeFocalStop = focalStop
        usingPhysicalPrimeLens = true
        baseWideZoomFactor = 1.0
        configurePhotoOutputCapabilities(pOut: pOut, device: newDevice, profile: captureProfile, highRes: highResExportEnabled, targetMegapixels: targetMegapixels)
        configureCameraControlsIfSupported(session: session, device: newDevice)
        if let conn = videoOutput?.connection(with: .video) {
          if #available(iOS 17.0, *) {
            if conn.isVideoRotationAngleSupported(90) { conn.videoRotationAngle = 90 }
          } else if conn.isVideoOrientationSupported {
            conn.videoOrientation = .portrait
          }
          if conn.isVideoMirroringSupported {
            conn.automaticallyAdjustsVideoMirroring = false
            conn.isVideoMirrored = false
          }
        }
      } else {
        session.addInput(oldInput)
      }
      session.commitConfiguration()
      if (captureProfile == "raw" || captureProfile == "superraw") && pOut.isAppleProRAWSupported {
        let hasBayerAfter = pOut.availableRawPhotoPixelFormatTypes.contains { AVCapturePhotoOutput.isBayerRAWPixelFormat($0) }
        let wantProRawFallback = !hasBayerAfter
        if pOut.isAppleProRAWEnabled != wantProRawFallback {
          session.beginConfiguration()
          pOut.isAppleProRAWEnabled = wantProRawFallback
          session.commitConfiguration()
        }
      }
      updateRawFormatSelection(pOut: pOut, profile: captureProfile)
    } catch {
      // Keep existing device on swap failure.
    }
  }

  @objc func setFocusPoint(_ call: CAPPluginCall) {
    let x = CGFloat(min(1.0, max(0.0, call.getDouble("x") ?? 0.5)))
    let y = CGFloat(min(1.0, max(0.0, call.getDouble("y") ?? 0.5)))
    let lock = call.getBool("lock") ?? false
    let explicitReset = call.getBool("reset") ?? false

    sessionQueue.async { [weak self] in
      guard let self, let device = self.currentDevice else {
        call.resolve(["focused": false])
        return
      }
      let unlocking = !lock && (self.isFocusExposureLocked || explicitReset)
      let sensorPoint = unlocking
        ? CGPoint(x: 0.5, y: 0.5)
        : CGPoint(x: y, y: self.isFrontCamera ? x : (1.0 - x))
      var didFocus = false
      var didExpose = false
      do {
        try device.lockForConfiguration()
        if device.isFocusPointOfInterestSupported {
          device.focusPointOfInterest = sensorPoint
          if lock && device.isFocusModeSupported(.autoFocus) {
            device.focusMode = .autoFocus
            didFocus = true
          } else if device.isFocusModeSupported(.continuousAutoFocus) {
            device.focusMode = .continuousAutoFocus
            didFocus = true
          } else if device.isFocusModeSupported(.autoFocus) {
            device.focusMode = .autoFocus
            didFocus = true
          }
        }
        if device.isExposurePointOfInterestSupported {
          device.exposurePointOfInterest = sensorPoint
          if lock && device.isExposureModeSupported(.autoExpose) {
            device.exposureMode = .autoExpose
            didExpose = true
          } else if device.isExposureModeSupported(.continuousAutoExposure) {
            device.exposureMode = .continuousAutoExposure
            didExpose = true
          } else if device.isExposureModeSupported(.autoExpose) {
            device.exposureMode = .autoExpose
            didExpose = true
          }
        }
        if lock {
          device.isSubjectAreaChangeMonitoringEnabled = false
          self.isFocusExposureLocked = true
        } else {
          device.isSubjectAreaChangeMonitoringEnabled = true
          self.isFocusExposureLocked = false
        }
        device.unlockForConfiguration()
        call.resolve(["focused": didFocus || didExpose])
      } catch {
        call.resolve(["focused": false])
      }
    }
  }

  private static func computeHighlightSafePull(p50: Float, p99: Float, clipRatio: Float) -> Float {
    let excessClip = max(0.0, clipRatio - 0.012)
    let excessP99 = max(0.0, p99 - 0.86)
    let rawPull = -(excessClip * 6.5 + excessP99 * 3.2)
    let darkFloor = max(0.45, min(1.0, p50 / 0.05))
    return max(-1.6, min(0.0, rawPull * darkFloor))
  }

  @objc func setMeteringMode(_ call: CAPPluginCall) {
    let raw = (call.getString("mode") ?? "matrix").lowercased()
    let mode = (raw == "highlight") ? "highlight" : "matrix"
    cameraStateLock.lock()
    sharedMeteringMode = mode
    if mode != "highlight" {
      highlightSafeOffset = 0.0
    }
    let userBias = sharedExposureBias
    let manualActive = isManualExposureActive
    cameraStateLock.unlock()

    if mode != "highlight" && !manualActive {
      sessionQueue.async { [weak self] in
        guard let self, let device = self.currentDevice else { return }
        let clamped = min(device.maxExposureTargetBias, max(device.minExposureTargetBias, userBias))
        do {
          try device.lockForConfiguration()
          device.setExposureTargetBias(clamped, completionHandler: nil)
          device.unlockForConfiguration()
          self.cameraStateLock.lock()
          self.lastHighlightAppliedBias = clamped
          self.cameraStateLock.unlock()
        } catch {
          // Ignore lock failure.
        }
      }
    }
    call.resolve(["mode": mode])
  }

  @objc func setExposureBias(_ call: CAPPluginCall) {
    let ev = Float(call.getDouble("ev") ?? 0.0)
    sessionQueue.async { [weak self] in
      guard let self, let device = self.currentDevice else {
        call.resolve(["ev": 0])
        return
      }
      self.cameraStateLock.lock()
      let hlOffset = (self.sharedMeteringMode == "highlight") ? self.highlightSafeOffset : 0.0
      self.cameraStateLock.unlock()
      let clampedUser = min(device.maxExposureTargetBias, max(device.minExposureTargetBias, ev))
      let clampedTotal = min(device.maxExposureTargetBias, max(device.minExposureTargetBias, clampedUser + hlOffset))
      do {
        try device.lockForConfiguration()
        device.setExposureTargetBias(clampedTotal, completionHandler: nil)
        device.unlockForConfiguration()
        self.cameraStateLock.lock()
        self.sharedExposureBias = clampedUser
        self.lastHighlightAppliedBias = clampedTotal
        self.cameraStateLock.unlock()
        call.resolve(["ev": Double(clampedUser)])
      } catch {
        call.resolve(["ev": 0])
      }
    }
  }

  @objc func setWhiteBalanceKelvin(_ call: CAPPluginCall) {
    let auto = call.getBool("auto") ?? false
    let reqKelvin = Float(max(2200.0, min(10000.0, call.getDouble("kelvin") ?? 5200.0)))
    let reqTint = Float(max(-150.0, min(150.0, call.getDouble("tint") ?? 0.0)))

    sessionQueue.async { [weak self] in
      guard let self, let device = self.currentDevice else {
        call.resolve(["kelvin": Double(reqKelvin), "tint": Double(reqTint), "locked": false])
        return
      }
      do {
        try device.lockForConfiguration()
        if auto {
          if device.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) {
            device.whiteBalanceMode = .continuousAutoWhiteBalance
          }
          device.unlockForConfiguration()
          call.resolve(["kelvin": Double(reqKelvin), "tint": Double(reqTint), "locked": false])
          return
        }
        guard device.isWhiteBalanceModeSupported(.locked) else {
          device.unlockForConfiguration()
          call.resolve(["kelvin": Double(reqKelvin), "tint": Double(reqTint), "locked": false])
          return
        }
        let tt = AVCaptureDevice.WhiteBalanceTemperatureAndTintValues(temperature: reqKelvin, tint: reqTint)
        let rawGains = device.deviceWhiteBalanceGains(for: tt)
        let maxG = max(1.0, device.maxWhiteBalanceGain)
        let clamped = AVCaptureDevice.WhiteBalanceGains(
          redGain: max(1.0, min(maxG, rawGains.redGain)),
          greenGain: max(1.0, min(maxG, rawGains.greenGain)),
          blueGain: max(1.0, min(maxG, rawGains.blueGain))
        )
        device.setWhiteBalanceModeLocked(with: clamped, completionHandler: nil)
        device.unlockForConfiguration()
        call.resolve(["kelvin": Double(reqKelvin), "tint": Double(reqTint), "locked": true])
      } catch {
        call.resolve(["kelvin": Double(reqKelvin), "tint": Double(reqTint), "locked": false])
      }
    }
  }

  @objc func setManualFocus(_ call: CAPPluginCall) {
    let auto = call.getBool("auto") ?? false
    let lensPosition = Float(max(0.0, min(1.0, call.getDouble("lensPosition") ?? 0.5)))
    let peakingOpt = call.getBool("focusPeaking")

    if let peakingOpt {
      previewLock.lock()
      previewFocusPeaking = peakingOpt
      previewLock.unlock()
    }

    sessionQueue.async { [weak self] in
      guard let self, let device = self.currentDevice else {
        call.resolve(["lensPosition": Double(lensPosition), "locked": false, "focusPeaking": peakingOpt ?? false])
        return
      }
      self.previewLock.lock()
      let currentPeaking = self.previewFocusPeaking
      self.previewLock.unlock()

      do {
        try device.lockForConfiguration()
        if auto {
          if device.isFocusModeSupported(.continuousAutoFocus) {
            device.focusMode = .continuousAutoFocus
          }
          device.unlockForConfiguration()
          call.resolve(["lensPosition": Double(device.lensPosition), "locked": false, "focusPeaking": currentPeaking])
          return
        }
        guard device.isLockingFocusWithCustomLensPositionSupported else {
          device.unlockForConfiguration()
          call.resolve(["lensPosition": Double(device.lensPosition), "locked": false, "focusPeaking": currentPeaking])
          return
        }
        device.setFocusModeLocked(lensPosition: lensPosition, completionHandler: nil)
        device.unlockForConfiguration()
        call.resolve(["lensPosition": Double(lensPosition), "locked": true, "focusPeaking": currentPeaking])
      } catch {
        call.resolve(["lensPosition": Double(device.lensPosition), "locked": false, "focusPeaking": currentPeaking])
      }
    }
  }

  @objc func setExposureManual(_ call: CAPPluginCall) {
    let auto = call.getBool("auto") ?? false
    let reqIso = call.getDouble("iso")
    let reqDurSec = call.getDouble("exposureDurationSec")

    sessionQueue.async { [weak self] in
      guard let self, let device = self.currentDevice else {
        call.resolve(["iso": 100.0, "exposureDurationSec": 1.0 / 60.0, "locked": false])
        return
      }
      do {
        try device.lockForConfiguration()
        if auto {
          if device.isExposureModeSupported(.continuousAutoExposure) {
            device.exposureMode = .continuousAutoExposure
          }
          self.cameraStateLock.lock()
          self.isManualExposureActive = false
          self.cameraStateLock.unlock()
          let curIso = Double(device.iso)
          let curDur = CMTimeGetSeconds(device.exposureDuration)
          device.unlockForConfiguration()
          call.resolve(["iso": curIso, "exposureDurationSec": curDur.isFinite ? curDur : (1.0 / 60.0), "locked": false])
          return
        }
        guard device.isExposureModeSupported(.custom) else {
          let curIso = Double(device.iso)
          let curDur = CMTimeGetSeconds(device.exposureDuration)
          device.unlockForConfiguration()
          call.resolve(["iso": curIso, "exposureDurationSec": curDur.isFinite ? curDur : (1.0 / 60.0), "locked": false])
          return
        }
        let format = device.activeFormat
        let targetIso: Float
        if let reqIso {
          targetIso = max(format.minISO, min(format.maxISO, Float(reqIso)))
        } else {
          targetIso = AVCaptureDevice.currentISO
        }
        let targetDur: CMTime
        if let reqDurSec, reqDurSec > 0 {
          let minSec = CMTimeGetSeconds(format.minExposureDuration)
          let maxSec = CMTimeGetSeconds(format.maxExposureDuration)
          let clampedSec = max(minSec, min(maxSec, reqDurSec))
          targetDur = CMTimeMakeWithSeconds(clampedSec, preferredTimescale: 1_000_000)
        } else {
          targetDur = AVCaptureDevice.currentExposureDuration
        }
        device.setExposureModeCustom(duration: targetDur, iso: targetIso, completionHandler: nil)
        self.cameraStateLock.lock()
        self.isManualExposureActive = true
        self.cameraStateLock.unlock()
        let appliedIso = targetIso == AVCaptureDevice.currentISO ? Double(device.iso) : Double(targetIso)
        let appliedDur = targetDur == AVCaptureDevice.currentExposureDuration
          ? CMTimeGetSeconds(device.exposureDuration)
          : CMTimeGetSeconds(targetDur)
        device.unlockForConfiguration()
        call.resolve([
          "iso": appliedIso,
          "exposureDurationSec": appliedDur.isFinite ? appliedDur : (1.0 / 60.0),
          "locked": true,
        ])
      } catch {
        call.resolve(["iso": Double(device.iso), "exposureDurationSec": 1.0 / 60.0, "locked": false])
      }
    }
  }

  @objc func setFocusPeaking(_ call: CAPPluginCall) {
    let enabled = call.getBool("enabled") ?? false
    let threshold = call.getDouble("threshold")
    previewLock.lock()
    previewFocusPeaking = enabled
    if let threshold {
      previewFocusPeakingThreshold = max(0.05, min(0.8, threshold))
    }
    previewLock.unlock()
    call.resolve(["enabled": enabled])
  }

  @objc func setNativeScopes(_ call: CAPPluginCall) {
    let histogram = call.getBool("histogram") ?? false
    let zebra = call.getBool("zebra") ?? false
    let zebraThreshold = max(0.5, min(1.0, call.getDouble("zebraThreshold") ?? 0.95))
    previewLock.lock()
    previewHistogramEnabled = histogram
    previewZebraEnabled = zebra
    previewZebraThreshold = zebraThreshold
    previewLock.unlock()
    call.resolve(["histogram": histogram, "zebra": zebra, "zebraThreshold": zebraThreshold])
  }

  private func emitHistogramSample(from pixelBuffer: CVPixelBuffer) {
    let pixelFmt = CVPixelBufferGetPixelFormatType(pixelBuffer)
    let isHalf = (pixelFmt == kCVPixelFormatType_64RGBAHalf)
    guard pixelFmt == kCVPixelFormatType_32BGRA || isHalf else { return }
    CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }
    guard let baseAddr = CVPixelBufferGetBaseAddress(pixelBuffer) else { return }
    let width = CVPixelBufferGetWidth(pixelBuffer)
    let height = CVPixelBufferGetHeight(pixelBuffer)
    let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
    let minStride = width * (isHalf ? 8 : 4)
    guard width >= 8, height >= 8, bytesPerRow >= minStride else { return }

    let ptr = baseAddr.assumingMemoryBound(to: UInt8.self)
    var bins = [Int](repeating: 0, count: 64)
    var total = 0
    var clipHiCount = 0
    var clipLoCount = 0

    var y = 0
    while y < height {
      let rowOffset = y * bytesPerRow
      var x = 0
      while x < width {
        let r: Double
        let g: Double
        let b: Double
        if isHalf {
          let off = rowOffset + x * 8
          let rH = UInt16(ptr[off]) | (UInt16(ptr[off + 1]) << 8)
          let gH = UInt16(ptr[off + 2]) | (UInt16(ptr[off + 3]) << 8)
          let bH = UInt16(ptr[off + 4]) | (UInt16(ptr[off + 5]) << 8)
          r = Double(max(0.0, min(1.0, trouvailleHalfToFloat(rH)))) * 255.0
          g = Double(max(0.0, min(1.0, trouvailleHalfToFloat(gH)))) * 255.0
          b = Double(max(0.0, min(1.0, trouvailleHalfToFloat(bH)))) * 255.0
        } else {
          let off = rowOffset + x * 4
          b = Double(ptr[off])
          g = Double(ptr[off + 1])
          r = Double(ptr[off + 2])
        }
        let luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
        let binIdx = max(0, min(63, Int(luma * (64.0 / 256.0))))
        bins[binIdx] += 1
        if luma >= 250.0 { clipHiCount += 1 }
        if luma <= 5.0 { clipLoCount += 1 }
        total += 1
        x += 8
      }
      y += 8
    }

    guard total > 0 else { return }
    let clipHi = Double(clipHiCount) / Double(total)
    let clipLo = Double(clipLoCount) / Double(total)
    notifyListeners("cameraHistogram", data: [
      "bins": bins,
      "clipHi": clipHi,
      "clipLo": clipLo,
    ])
  }

  @objc func triggerMechanicalHaptic(_ call: CAPPluginCall) {
    let kind = call.getString("kind") ?? "detent"
    let intensity = call.getDouble("intensity").map { Float($0) }
    let sharpness = call.getDouble("sharpness").map { Float($0) }
    TrouvailleHapticsEngine.shared.play(kind: kind, intensity: intensity, sharpness: sharpness)
    call.resolve()
  }

  // MARK: - Concurrent Still Photo Capture (Cap 4, 10-bit P3 HEIC Disk Roll, Async Vision, EXIF)

  @objc func setLivePhotoEnabled(_ call: CAPPluginCall) {
    let enabled = call.getBool("enabled") ?? false
    sessionQueue.async { [weak self] in
      guard let self else {
        call.resolve(["enabled": false, "supported": false])
        return
      }
      self.livePhotoEnabled = enabled
      guard let session = self.captureSession, let pOut = self.photoOutput else {
        call.resolve(["enabled": false, "supported": false])
        return
      }
      let supported = pOut.isLivePhotoCaptureSupported
      let isNatural = (self.captureProfile == "natural")
      session.beginConfiguration()
      if enabled && supported && isNatural {
        if pOut.isDepthDataDeliveryEnabled {
          pOut.isDepthDataDeliveryEnabled = false
        }
        pOut.isLivePhotoCaptureEnabled = true
        if !self.videoModePrepared,
           self.audioInput == nil,
           self.livePhotoAudioInput == nil,
           AVCaptureDevice.authorizationStatus(for: .audio) == .authorized,
           let mic = AVCaptureDevice.default(for: .audio),
           let aIn = try? AVCaptureDeviceInput(device: mic),
           session.canAddInput(aIn) {
          session.addInput(aIn)
          self.livePhotoAudioInput = aIn
        }
      } else {
        pOut.isLivePhotoCaptureEnabled = false
        if let dev = self.currentDevice {
          pOut.isDepthDataDeliveryEnabled = self.canEnableDepthDelivery(for: dev, pOut: pOut, isNatural: isNatural)
        } else if pOut.isDepthDataDeliverySupported {
          pOut.isDepthDataDeliveryEnabled = isNatural
        }
        if let lpIn = self.livePhotoAudioInput {
          if session.inputs.contains(lpIn) {
            session.removeInput(lpIn)
          }
          self.livePhotoAudioInput = nil
        }
      }
      session.commitConfiguration()
      if let dev = self.currentDevice {
        self.ensureUltraWideZoomUnblockedIfNeeded(
          session: session,
          device: dev,
          pOut: pOut,
          isFront: self.isFrontCamera,
          wideBase: self.baseWideZoomFactor
        )
      }
      call.resolve([
        "enabled": pOut.isLivePhotoCaptureEnabled,
        "supported": supported,
      ])
    }
  }

  @objc func capturePhoto(_ call: CAPPluginCall) {
    let flashMode = call.getString("flashMode") ?? "off"
    let maxEdge = CGFloat(call.getDouble("maxEdge") ?? 2560)
    let quality = CGFloat(min(1.0, max(0.5, call.getDouble("quality") ?? 0.96)))
    let mirror = call.getBool("mirror") ?? false
    let stockName = call.getString("stockName")
    let format = (call.getString("format") ?? "heic").lowercased()
    let asyncMask = call.getBool("asyncMask") ?? true
    let suppressShutterSound = call.getBool("suppressShutterSound") ?? false
    let flashStyle = (call.getString("flashStyle") ?? "film").lowercased()
    let livePhoto = call.getBool("livePhoto") ?? false
    let captureId = call.getString("captureId") ?? UUID().uuidString.lowercased()

    var cropRect: CGRect?
    if let cropObj = call.getObject("crop") {
      let cx = trouvailleJsDouble(cropObj, "x", default: 0.0)
      let cy = trouvailleJsDouble(cropObj, "y", default: 0.0)
      let cw = trouvailleJsDouble(cropObj, "width", default: 0.0)
      let ch = trouvailleJsDouble(cropObj, "height", default: 0.0)
      if cw > 0.001, ch > 0.001 {
        cropRect = CGRect(x: cx, y: cy, width: cw, height: ch)
      }
    }

    sessionQueue.async { [weak self] in
      guard let self, let photoOutput = self.photoOutput, self.captureSession?.isRunning == true else {
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      let activeCount = self.preFireCaptures.count + self.inFlightCapturesByUniqueID.count
      if activeCount >= Self.maxInFlightCaptures {
        call.reject("CAPTURE_BUSY")
        return
      }

      let capture = InFlightCapture(
        captureId: captureId,
        call: call,
        maxEdge: maxEdge,
        quality: quality,
        cropRect: cropRect,
        mirror: mirror,
        rotation: self.currentCaptureRotationDegrees(),
        stockName: stockName,
        format: format,
        asyncMask: asyncMask,
        suppressShutterSound: suppressShutterSound,
        flashStyle: flashStyle,
        livePhoto: livePhoto
      )
      self.preFireCaptures[captureId] = capture

      // Per-capture 30s safety timeout
      self.sessionQueue.asyncAfter(deadline: .now() + 30) { [weak self] in
        guard let self, !capture.isFinished else { return }
        self.failCapture(capture, reason: "CAPTURE_TIMEOUT")
      }

      let wantsFlash = (flashMode == "on" || flashMode == "auto")
      if self.isFrontCamera && wantsFlash {
        let desiredFront: AVCaptureDevice.FlashMode = flashMode == "on" ? .on : .auto
        if photoOutput.supportedFlashModes.contains(desiredFront) {
          capture.screenFlashFired = false
          self.fireNativePhotoOutput(capture: capture, photoOutput: photoOutput, flashMode: flashMode)
          return
        }
        let needsRetinaFallback = (flashMode == "on") || (flashMode == "auto" && photoOutput.isFlashScene)
        if !needsRetinaFallback {
          capture.screenFlashFired = false
          self.fireNativePhotoOutput(capture: capture, photoOutput: photoOutput, flashMode: "off")
          return
        }
        let overlayColor = self.computeTrueToneFlashColor()
        DispatchQueue.main.async {
          self.presentRetinaFlashOverlay(color: overlayColor) { illuminated in
            self.sessionQueue.async {
              guard !capture.isFinished else { return }
              capture.screenFlashFired = illuminated
              self.waitForFrontFlashExposureAndFire(
                capture: capture,
                photoOutput: photoOutput,
                startedAt: CACurrentMediaTime(),
                settledCount: 0
              )
            }
          }
        }
        return
      }

      self.fireNativePhotoOutput(capture: capture, photoOutput: photoOutput, flashMode: self.isFrontCamera ? "off" : flashMode)
    }
  }

  private func computeTrueToneFlashColor() -> UIColor {
    var kelvin: Float = 4800
    if let device = lockedCurrentDevice() {
      let gains = device.deviceWhiteBalanceGains
      let maxGain = max(1.0, device.maxWhiteBalanceGain)
      let safeGains = AVCaptureDevice.WhiteBalanceGains(
        redGain: max(1.0, min(maxGain, gains.redGain)),
        greenGain: max(1.0, min(maxGain, gains.greenGain)),
        blueGain: max(1.0, min(maxGain, gains.blueGain))
      )
      let tt = device.temperatureAndTintValues(for: safeGains)
      if tt.temperature.isFinite {
        kelvin = max(2800, min(6500, tt.temperature))
      }
    }
    let r: CGFloat
    let g: CGFloat
    let b: CGFloat
    if kelvin <= 4500 {
      let t = CGFloat((kelvin - 2800) / (4500 - 2800))
      r = 1.00
      g = 0.86 + (0.95 - 0.86) * t
      b = 0.70 + (0.88 - 0.70) * t
    } else {
      let t = CGFloat((kelvin - 4500) / (6500 - 4500))
      r = 1.00 + (0.96 - 1.00) * t
      g = 0.95 + (0.98 - 0.95) * t
      b = 0.88 + (1.00 - 0.88) * t
    }
    let rb = r + (1.0 - r) * 0.6
    let gb = g + (1.0 - g) * 0.6
    let bb = b + (1.0 - b) * 0.6
    return UIColor(red: rb, green: gb, blue: bb, alpha: 1.0)
  }

  private func waitForFrontFlashExposureAndFire(
    capture: InFlightCapture,
    photoOutput: AVCapturePhotoOutput,
    startedAt: CFTimeInterval,
    settledCount: Int
  ) {
    guard !capture.isFinished else { return }
    let elapsed = CACurrentMediaTime() - startedAt
    let isAdjusting = currentDevice?.isAdjustingExposure ?? false
    let nextSettled = (elapsed >= 0.16 && !isAdjusting) ? (settledCount + 1) : 0
    if (elapsed >= 0.16 && nextSettled >= 2) || elapsed >= 0.45 {
      if let device = currentDevice {
        do {
          try device.lockForConfiguration()
          if lockedFlashExposureCount == 0 {
            priorFlashExposureMode = device.exposureMode
            priorFlashWhiteBalanceMode = device.whiteBalanceMode
          }
          if device.isExposureModeSupported(.locked) {
            device.exposureMode = .locked
          }
          if device.isWhiteBalanceModeSupported(.locked) {
            device.whiteBalanceMode = .locked
          }
          device.unlockForConfiguration()
          capture.lockedFlashExposure = true
          lockedFlashExposureCount += 1
        } catch {
          // Proceed without AE/AWB lock if configuration lock fails.
        }
      }
      fireNativePhotoOutput(capture: capture, photoOutput: photoOutput, flashMode: "off")
      return
    }
    sessionQueue.asyncAfter(deadline: .now() + 0.03) { [weak self] in
      self?.waitForFrontFlashExposureAndFire(capture: capture, photoOutput: photoOutput, startedAt: startedAt, settledCount: nextSettled)
    }
  }

  private func releaseFlashExposureLock(for capture: InFlightCapture) {
    guard capture.lockedFlashExposure else { return }
    capture.lockedFlashExposure = false
    lockedFlashExposureCount = max(0, lockedFlashExposureCount - 1)
    guard lockedFlashExposureCount == 0 else { return }
    guard let device = currentDevice else {
      priorFlashExposureMode = nil
      priorFlashWhiteBalanceMode = nil
      return
    }
    do {
      try device.lockForConfiguration()
      if let prior = priorFlashExposureMode, device.isExposureModeSupported(prior) {
        device.exposureMode = prior
      } else if device.isExposureModeSupported(.continuousAutoExposure) {
        device.exposureMode = .continuousAutoExposure
      }
      if let prior = priorFlashWhiteBalanceMode, device.isWhiteBalanceModeSupported(prior) {
        device.whiteBalanceMode = prior
      } else if device.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) {
        device.whiteBalanceMode = .continuousAutoWhiteBalance
      }
      device.unlockForConfiguration()
    } catch {
      // Best-effort restore.
    }
    priorFlashExposureMode = nil
    priorFlashWhiteBalanceMode = nil
  }

  private static func selectFusionBracketOffsets(isHighDR: Bool, maxBracketCount: Int) -> [Float] {
    let lowRamDevice = ProcessInfo.processInfo.physicalMemory < 5_500_000_000
    let maxAllowed = lowRamDevice ? 3 : 4
    let count = min(maxAllowed, maxBracketCount)
    guard count >= 3 else { return [] }
    if isHighDR {
      return Array([-1.5, 0.0, 0.0, 0.0].prefix(count))
    }
    return [Float](repeating: 0.0, count: count)
  }

  private func fireNativePhotoOutput(capture: InFlightCapture, photoOutput: AVCapturePhotoOutput, flashMode: String) {
    // Finish any active smooth zoom ramp before constructing photo settings so depth, RAW, and framing match the target stop.
    if let dev = currentDevice, dev.isRampingVideoZoom {
      let targetFactor: CGFloat
      if usingPhysicalPrimeLens {
        let lensStop = nativeStopForPhysicalDevice(dev)
        targetFactor = max(1.0, uiZoomFactor / max(0.25, lensStop))
      } else {
        targetFactor = uiZoomFactor * baseWideZoomFactor
      }
      let clamped = min(dev.maxAvailableVideoZoomFactor, max(dev.minAvailableVideoZoomFactor, targetFactor))
      do {
        try dev.lockForConfiguration()
        dev.cancelVideoZoomRamp()
        dev.videoZoomFactor = clamped
        dev.unlockForConfiguration()
      } catch {
        // Proceed with current zoom factor if configuration lock fails.
      }
    }

    let desired: AVCaptureDevice.FlashMode = flashMode == "on" ? .on : flashMode == "auto" ? .auto : .off
    let settings: AVCapturePhotoSettings
    let isRaw: Bool
    var isBayerRaw = false
    var isAppleProRaw = false
    var isBracketedFusion = false
    let canAttemptRaw: Bool = {
      guard wantsRawCapture,
            let fmt = rawPixelFormat,
            photoOutput.availableRawPhotoPixelFormatTypes.contains(fmt) else { return false }
      if AVCapturePhotoOutput.isBayerRAWPixelFormat(fmt) {
        // AVFoundation strictly requires videoZoomFactor == 1.0 for Bayer RAW; fall back to processed HEVC when zoomed.
        return abs((currentDevice?.videoZoomFactor ?? 1.0) - 1.0) < 0.001
      }
      return true
    }()
    if canAttemptRaw,
       let fmt = rawPixelFormat {
      isRaw = true
      isBayerRaw = AVCapturePhotoOutput.isBayerRAWPixelFormat(fmt)
      isAppleProRaw = AVCapturePhotoOutput.isAppleProRAWPixelFormat(fmt)
      cameraStateLock.lock()
      let highDR = latestIsHighDRScene
      let isManualExp = isManualExposureActive
      cameraStateLock.unlock()
      let hasFusionRamHeadroom: Bool = {
        if #available(iOS 13.0, *) {
          let minHeadroom: UInt64 = ProcessInfo.processInfo.physicalMemory < 5_500_000_000 ? 520_000_000 : 380_000_000
          return UInt64(os_proc_available_memory()) >= minHeadroom
        }
        return true
      }()
      let rawOffsets = Self.selectFusionBracketOffsets(
        isHighDR: highDR,
        maxBracketCount: photoOutput.maxBracketedCapturePhotoCount
      )
      if isBayerRaw,
         captureProfile == "superraw",
         desired == .off,
         !isManualExp,
         hasFusionRamHeadroom,
         rawOffsets.count >= 2,
         rawOffsets.count <= photoOutput.maxBracketedCapturePhotoCount {
        let minBias = currentDevice?.minExposureTargetBias ?? -2.0
        let maxBias = currentDevice?.maxExposureTargetBias ?? 2.0
        let clampedOffsets = rawOffsets.map { max(minBias, min(maxBias, $0)) }
        let bracketSettings: [AVCaptureBracketedStillImageSettings] = clampedOffsets.map { ev in
          AVCaptureAutoExposureBracketedStillImageSettings.autoExposureSettings(exposureTargetBias: ev)
        }
        let bSettings = AVCapturePhotoBracketSettings(
          rawPixelFormatType: fmt,
          processedFormat: nil,
          bracketedSettings: bracketSettings
        )
        if photoOutput.isLensStabilizationDuringBracketedCaptureSupported {
          bSettings.isLensStabilizationEnabled = true
        }
        settings = bSettings
        isBracketedFusion = true
        capture.expectedFrameCount = clampedOffsets.count
        capture.bracketOffsets = clampedOffsets
      } else {
        settings = AVCapturePhotoSettings(rawPixelFormatType: fmt)
        if isAppleProRaw {
          settings.photoQualityPrioritization = .quality
        }
      }
    } else {
      if photoOutput.availablePhotoCodecTypes.contains(.hevc) {
        settings = AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.hevc])
      } else {
        settings = AVCapturePhotoSettings()
      }
      isRaw = false
      // Unlock full Apple Photonic Engine, Deep Fusion, and Smart HDR 5 on every processed capture.
      settings.photoQualityPrioritization = .quality
      if photoOutput.isVirtualDeviceFusionSupported {
        settings.isAutoVirtualDeviceFusionEnabled = true
      }
      if photoOutput.isContentAwareDistortionCorrectionEnabled {
        settings.isAutoContentAwareDistortionCorrectionEnabled = true
      }
    }
    capture.wasRawCapture = isRaw

    // AVCapturePhotoBracketSettings strictly forbids maxPhotoDimensions, isShutterSoundSuppressionEnabled,
    // flashMode, photoQualityPrioritization, Constant Color, and concurrent depth delivery.
    if !isBracketedFusion {
      if #available(iOS 16.0, *) {
        let outputMaxPx = Int64(photoOutput.maxPhotoDimensions.width) * Int64(photoOutput.maxPhotoDimensions.height)
        var effectiveMaxPx = outputMaxPx
        if isBayerRaw {
          // Pure Bayer RAW is natively 12MP on iPhone sensors; clamp maxPhotoDimensions to <= 12.6MP.
          effectiveMaxPx = min(effectiveMaxPx, 12_600_000)
        }
        if isAppleProRaw {
          let lowRamDevice = ProcessInfo.processInfo.physicalMemory < 5_500_000_000
          let minHeadroom: UInt64 = lowRamDevice ? 520_000_000 : 380_000_000
          if UInt64(os_proc_available_memory()) < minHeadroom {
            effectiveMaxPx = min(effectiveMaxPx, 12_600_000)
          }
        }
        if let dev = currentDevice,
           (uiZoomFactor < 0.95 || dev.deviceType == .builtInUltraWideCamera) {
          // Cap Ultra-Wide captures to the Ultra-Wide physical sensor's max photo dimensions (e.g. 12MP on 14/15 Pro, 48MP on 16+ Pro).
          let uwSensor = dev.deviceType == .builtInUltraWideCamera
            ? dev
            : dev.constituentDevices.first(where: { $0.deviceType == .builtInUltraWideCamera })
          if let uwMaxPx = uwSensor?.activeFormat.supportedMaxPhotoDimensions
            .map({ Int64($0.width) * Int64($0.height) })
            .max(), uwMaxPx > 0 {
            effectiveMaxPx = min(effectiveMaxPx, uwMaxPx)
          }
        }
        if let dev = currentDevice, effectiveMaxPx < outputMaxPx {
          let capped = dev.activeFormat.supportedMaxPhotoDimensions
            .filter { Int64($0.width) * Int64($0.height) <= effectiveMaxPx }
            .max { Int64($0.width) * Int64($0.height) < Int64($1.width) * Int64($1.height) }
          settings.maxPhotoDimensions = capped ?? photoOutput.maxPhotoDimensions
        } else {
          settings.maxPhotoDimensions = photoOutput.maxPhotoDimensions
        }
      } else if !isRaw {
        settings.isHighResolutionPhotoEnabled = true
      }

      if #available(iOS 18.0, *) {
        if capture.suppressShutterSound && photoOutput.isShutterSoundSuppressionSupported {
          settings.isShutterSoundSuppressionEnabled = true
        }
      }

      let willFireFlash = !isRaw && ((desired == .on) || (desired == .auto && photoOutput.isFlashScene))
      if !isRaw {
        // Balanced prioritization on flash keeps Photonic Engine & Smart HDR while cutting slow-sync lag ~45%.
        settings.photoQualityPrioritization = willFireFlash ? .balanced : .quality
      }
      if photoOutput.supportedFlashModes.contains(desired) {
        settings.flashMode = desired
      } else if photoOutput.supportedFlashModes.contains(.off) {
        settings.flashMode = .off
      }
      if #available(iOS 18.0, *) {
        if capture.flashStyle == "true-color",
           !isRaw,
           willFireFlash,
           settings.flashMode != .off,
           photoOutput.isConstantColorSupported {
          settings.isConstantColorEnabled = true
          settings.isConstantColorFallbackPhotoDeliveryEnabled = false
          settings.photoQualityPrioritization = .quality
          capture.usedConstantColor = true
        }
      }
      if photoOutput.isAutoRedEyeReductionSupported {
        // Disable extra red-eye pre-flash burst (+300-500ms lag & eye-blink reflex), matching modern Camera.app.
        settings.isAutoRedEyeReductionEnabled = false
      }
      let wantsLivePhoto = !isRaw && !willFireFlash && capture.livePhoto && photoOutput.isLivePhotoCaptureEnabled
      if wantsLivePhoto, let dir = try? trouvailleDocumentsSubdir("photos") {
        let safeId = Self.sanitizedFileId(capture.captureId)
        let liveURL = dir.appendingPathComponent("\(safeId)-live.mov")
        if FileManager.default.fileExists(atPath: liveURL.path) {
          try? FileManager.default.removeItem(at: liveURL)
        }
        settings.livePhotoMovieFileURL = liveURL
        if photoOutput.availableLivePhotoVideoCodecTypes.contains(.hevc) {
          settings.livePhotoVideoCodecType = .hevc
        }
        pendingLivePhotoByUniqueID[settings.uniqueID] = capture.captureId
        capture.expectsLivePhoto = true
      }
      if !wantsLivePhoto,
         !isRaw,
         !willFireFlash,
         photoOutput.isDepthDataDeliveryEnabled,
         let dev = currentDevice,
         self.isZoomSupportedForDepth(device: dev) {
        if #available(iOS 18.0, *), settings.isConstantColorEnabled {
          // Constant Color flash disables concurrent depth delivery.
        } else {
          settings.isDepthDataDeliveryEnabled = true
          settings.isDepthDataFiltered = true
          settings.embedsDepthDataInPhoto = true
        }
      }
    }
    if let conn = photoOutput.connection(with: .video) {
      if #available(iOS 17.0, *) {
        if conn.isVideoRotationAngleSupported(90) { conn.videoRotationAngle = 90 }
      } else {
        if conn.isVideoOrientationSupported { conn.videoOrientation = .portrait }
      }
      if conn.isVideoMirroringSupported {
        conn.automaticallyAdjustsVideoMirroring = false
        conn.isVideoMirrored = false
      }
    }

    let uid = settings.uniqueID
    capture.uniqueID = uid
    preFireCaptures.removeValue(forKey: capture.captureId)
    inFlightCapturesByUniqueID[uid] = capture
    photoOutput.capturePhoto(with: settings, delegate: self)
  }

  private func cancelAllPendingCaptures(reason: String) {
    let pre = Array(preFireCaptures.values)
    let active = Array(inFlightCapturesByUniqueID.values)
    preFireCaptures.removeAll()
    inFlightCapturesByUniqueID.removeAll()
    pendingLivePhotoByUniqueID.removeAll()
    for cap in pre + active where !cap.isFinished {
      cap.isFinished = true
      releaseFlashExposureLock(for: cap)
      cap.call.reject(reason)
    }
    DispatchQueue.main.async { self.dismissRetinaFlashOverlay() }
  }

  private func failCapture(_ capture: InFlightCapture, reason: String) {
    guard !capture.isFinished else { return }
    capture.isFinished = true
    preFireCaptures.removeValue(forKey: capture.captureId)
    if let uid = capture.uniqueID {
      inFlightCapturesByUniqueID.removeValue(forKey: uid)
    }
    releaseFlashExposureLock(for: capture)
    if capture.screenFlashFired {
      DispatchQueue.main.async { self.dismissRetinaFlashOverlay() }
    }
    capture.call.reject(reason)
  }

  private func resolveCapture(_ capture: InFlightCapture, payload: [String: Any]) {
    sessionQueue.async { [weak self] in
      guard let self, !capture.isFinished else { return }
      capture.isFinished = true
      self.preFireCaptures.removeValue(forKey: capture.captureId)
      if let uid = capture.uniqueID {
        self.inFlightCapturesByUniqueID.removeValue(forKey: uid)
      }
      capture.call.resolve(payload)
    }
  }

  // MARK: - Session Configuration (Physical-Lens Bayer SuperRAW + 24MP/48MP + Dedicated videoDataQueue)

  private func configurePhotoOutputCapabilities(
    pOut: AVCapturePhotoOutput,
    device: AVCaptureDevice,
    profile: String,
    highRes: Bool,
    targetMegapixels: Int = 12
  ) {
    pOut.maxPhotoQualityPrioritization = .quality
    if pOut.isContentAwareDistortionCorrectionSupported {
      pOut.isContentAwareDistortionCorrectionEnabled = true
    }

    let resolvedTargetMp = targetMegapixels > 0 ? targetMegapixels : (highRes ? 48 : 12)
    let desiredTargetPx: Int64
    if resolvedTargetMp <= 12 {
      desiredTargetPx = 12_600_000
    } else if resolvedTargetMp <= 24 {
      desiredTargetPx = 25_000_000
    } else {
      desiredTargetPx = 50_000_000
    }

    if #available(iOS 16.0, *) {
      // Verify activeFormat selects a 4:3 Display P3 format exposing the highest synchronous
      // photo dimensions (8064x6048 on 48MP sensors, 5712x4284 on 24MP, 4032x3024 on 12MP) at >=30fps (prefer 60fps).
      let currentMaxPx = device.activeFormat.supportedMaxPhotoDimensions
        .map { Int64($0.width) * Int64($0.height) }
        .filter { $0 <= desiredTargetPx }
        .max() ?? 0
      let currentIsP3 = device.activeFormat.supportedColorSpaces.contains(.P3_D65)
      let isVirtualUltraWide = (device.deviceType == .builtInTripleCamera || device.deviceType == .builtInDualWideCamera)
      let formatAllowsDepthWithUltraWide: (AVCaptureDevice.Format) -> Bool = { fmt in
        guard !fmt.supportedDepthDataFormats.isEmpty else { return false }
        if !isVirtualUltraWide { return true }
        if #available(iOS 17.2, *) {
          return fmt.zoomFactorsOutsideOfVideoZoomRangesForDepthDeliverySupported
        }
        return false
      }
      let currentHasDepth = formatAllowsDepthWithUltraWide(device.activeFormat)
      let currentFps = device.activeFormat.videoSupportedFrameRateRanges.map { $0.maxFrameRate }.max() ?? 0.0
      let preferDepthFormat = (profile == "natural")

      let bestFormat = device.formats
        .filter { fmt in
          guard fmt.isHighestPhotoQualitySupported else { return false }
          let d = CMVideoFormatDescriptionGetDimensions(fmt.formatDescription)
          guard d.width > 0 && d.height > 0 else { return false }
          let ratio = Double(max(d.width, d.height)) / Double(min(d.width, d.height))
          guard abs(ratio - (4.0 / 3.0)) < 0.05 else { return false }
          let maxFps = fmt.videoSupportedFrameRateRanges.map { $0.maxFrameRate }.max() ?? 0.0
          return maxFps >= 29.9
        }
        .max { a, b in
          let aMaxPx = a.supportedMaxPhotoDimensions.map { Int64($0.width) * Int64($0.height) }.filter { $0 <= desiredTargetPx }.max() ?? 0
          let bMaxPx = b.supportedMaxPhotoDimensions.map { Int64($0.width) * Int64($0.height) }.filter { $0 <= desiredTargetPx }.max() ?? 0
          if aMaxPx != bMaxPx { return aMaxPx < bMaxPx }
          let aP3 = a.supportedColorSpaces.contains(.P3_D65) ? 1 : 0
          let bP3 = b.supportedColorSpaces.contains(.P3_D65) ? 1 : 0
          if aP3 != bP3 { return aP3 < bP3 }
          if preferDepthFormat {
            let aDepth = formatAllowsDepthWithUltraWide(a) ? 1 : 0
            let bDepth = formatAllowsDepthWithUltraWide(b) ? 1 : 0
            if aDepth != bDepth { return aDepth < bDepth }
          }
          let aFps = min(60.0, a.videoSupportedFrameRateRanges.map { $0.maxFrameRate }.max() ?? 0.0)
          let bFps = min(60.0, b.videoSupportedFrameRateRanges.map { $0.maxFrameRate }.max() ?? 0.0)
          if abs(aFps - bFps) > 1.0 { return aFps < bFps }
          let ad = CMVideoFormatDescriptionGetDimensions(a.formatDescription)
          let bd = CMVideoFormatDescriptionGetDimensions(b.formatDescription)
          let aPx = Int64(ad.width) * Int64(ad.height)
          let bPx = Int64(bd.width) * Int64(bd.height)
          // Avoid 12MP (4032x3024, 48.8 MB/frame) live preview streams when 1440p (<= 2.8 MP, 11 MB/frame) is available.
          let aSanePreview = (aPx <= 2_800_000) ? 1 : 0
          let bSanePreview = (bPx <= 2_800_000) ? 1 : 0
          if aSanePreview != bSanePreview { return aSanePreview < bSanePreview }
          return aPx < bPx
        }

      if let best = bestFormat, best !== device.activeFormat {
        let bestMaxPx = best.supportedMaxPhotoDimensions
          .map { Int64($0.width) * Int64($0.height) }
          .filter { $0 <= desiredTargetPx }
          .max() ?? 0
        let needsUpgrade = (bestMaxPx > currentMaxPx)
          || (!currentIsP3 && best.supportedColorSpaces.contains(.P3_D65))
          || (preferDepthFormat && !currentHasDepth && formatAllowsDepthWithUltraWide(best))
          || (currentFps < 29.9)
        if needsUpgrade {
          do {
            try device.lockForConfiguration()
            device.activeFormat = best
            if best.isGlobalToneMappingSupported {
              device.isGlobalToneMappingEnabled = false
            }
            device.unlockForConfiguration()
          } catch {
            // Keep default .photo preset format on lock failure.
          }
        }
      }
    }

    if profile == "proraw" && pOut.isAppleProRAWSupported {
      pOut.isAppleProRAWEnabled = true
    } else if (profile == "raw" || profile == "superraw") {
      // Keep ProRAW disabled first if Bayer RAW is present so Bayer formats remain exposed.
      let hasBayer = pOut.availableRawPhotoPixelFormatTypes.contains { AVCapturePhotoOutput.isBayerRAWPixelFormat($0) }
      if !hasBayer && pOut.isAppleProRAWSupported {
        pOut.isAppleProRAWEnabled = true
      } else if pOut.isAppleProRAWSupported {
        pOut.isAppleProRAWEnabled = false
      }
    } else if pOut.isAppleProRAWSupported {
      pOut.isAppleProRAWEnabled = false
    }

    var photoPortraitW = 0
    var photoPortraitH = 0
    var sensorMaxPx: Int64 = 0
    if #available(iOS 16.0, *) {
      let supported = device.activeFormat.supportedMaxPhotoDimensions
      for fmt in device.formats {
        for dim in fmt.supportedMaxPhotoDimensions {
          let px = Int64(dim.width) * Int64(dim.height)
          if px > sensorMaxPx { sensorMaxPx = px }
        }
      }
      // Synchronous local Roll capture keeps isAutoDeferredPhotoDeliveryEnabled == false:
      // 8064x6048 (48MP HEIF Max), 5712x4284 (24MP), or 4032x3024 (12MP HD) depending on targetMegapixels.
      let maxPixelsCap: Int64 = desiredTargetPx
      let capped = supported
        .filter { Int64($0.width) * Int64($0.height) <= maxPixelsCap }
        .max { Int64($0.width) * Int64($0.height) < Int64($1.width) * Int64($1.height) }
      if let best = capped ?? supported.min(by: { Int64($0.width) * Int64($0.height) < Int64($1.width) * Int64($1.height) }) {
        pOut.maxPhotoDimensions = best
        photoPortraitW = min(Int(best.width), Int(best.height))
        photoPortraitH = max(Int(best.width), Int(best.height))
      }
    } else {
      pOut.isHighResolutionCaptureEnabled = true
      let hiDims = device.activeFormat.highResolutionStillImageDimensions
      if hiDims.width > 0 && hiDims.height > 0 {
        photoPortraitW = min(Int(hiDims.width), Int(hiDims.height))
        photoPortraitH = max(Int(hiDims.width), Int(hiDims.height))
        sensorMaxPx = Int64(hiDims.width) * Int64(hiDims.height)
      }
    }
    if photoPortraitW > 0 && photoPortraitH > 0 {
      activePhotoPortraitWidth = photoPortraitW
      activePhotoPortraitHeight = photoPortraitH
    }
    let activePx = Int64(photoPortraitW) * Int64(photoPortraitH)
    self.sensorMaxPhotoMegapixels = (Double(max(sensorMaxPx, activePx)) / 1_000_000.0).rounded()
    let isNatural = (profile == "natural")
    if pOut.isContentAwareDistortionCorrectionSupported {
      pOut.isContentAwareDistortionCorrectionEnabled = isNatural
    } else {
      pOut.isContentAwareDistortionCorrectionEnabled = false
    }
    if #available(iOS 17.0, *) {
      if pOut.isAutoDeferredPhotoDeliverySupported {
        pOut.isAutoDeferredPhotoDeliveryEnabled = false
      }
      if pOut.isZeroShutterLagSupported {
        pOut.isZeroShutterLagEnabled = isNatural
      } else {
        pOut.isZeroShutterLagEnabled = false
      }
      if pOut.isResponsiveCaptureSupported {
        pOut.isResponsiveCaptureEnabled = isNatural
      } else {
        pOut.isResponsiveCaptureEnabled = false
      }
      if pOut.isFastCapturePrioritizationSupported {
        pOut.isFastCapturePrioritizationEnabled = isNatural
      } else {
        pOut.isFastCapturePrioritizationEnabled = false
      }
    }
    if #available(iOS 18.0, *) {
      let ccSupported = pOut.isConstantColorSupported
      self.constantColorSupported = ccSupported
      if ccSupported {
        pOut.isConstantColorEnabled = isNatural
      } else {
        pOut.isConstantColorEnabled = false
      }
    } else {
      self.constantColorSupported = false
    }
    if isNatural && self.livePhotoEnabled && pOut.isLivePhotoCaptureSupported {
      pOut.isDepthDataDeliveryEnabled = false
      pOut.isLivePhotoCaptureEnabled = true
    } else {
      pOut.isLivePhotoCaptureEnabled = false
      pOut.isDepthDataDeliveryEnabled = canEnableDepthDelivery(for: device, pOut: pOut, isNatural: isNatural)
    }
  }

  private func canEnableDepthDelivery(for device: AVCaptureDevice, pOut: AVCapturePhotoOutput, isNatural: Bool) -> Bool {
    guard isNatural && pOut.isDepthDataDeliverySupported else { return false }
    let isVirtualUltraWide = (device.deviceType == .builtInTripleCamera || device.deviceType == .builtInDualWideCamera)
    if !isVirtualUltraWide { return true }
    if #available(iOS 17.2, *) {
      return device.activeFormat.zoomFactorsOutsideOfVideoZoomRangesForDepthDeliverySupported
    }
    return false
  }

  private func ensureUltraWideZoomUnblockedIfNeeded(
    session: AVCaptureSession,
    device: AVCaptureDevice,
    pOut: AVCapturePhotoOutput,
    isFront: Bool,
    wideBase: CGFloat
  ) {
    let isVirtualUltraWide = !isFront && (device.deviceType == .builtInTripleCamera || device.deviceType == .builtInDualWideCamera)
    guard isVirtualUltraWide,
          wideBase > 1.05,
          pOut.isDepthDataDeliveryEnabled,
          device.minAvailableVideoZoomFactor > 1.05 else { return }
    session.beginConfiguration()
    pOut.isDepthDataDeliveryEnabled = false
    session.commitConfiguration()
  }

  private func isZoomSupportedForDepth(device: AVCaptureDevice) -> Bool {
    if device.isRampingVideoZoom || self.uiZoomFactor < 0.98 || device.deviceType == .builtInUltraWideCamera {
      return false
    }
    let z: CGFloat = device.videoZoomFactor
    let tol: CGFloat = 0.02
    if #available(iOS 17.2, *) {
      let ranges = device.activeFormat.supportedVideoZoomRangesForDepthDataDelivery
      if !ranges.isEmpty {
        for range in ranges {
          let minZ: CGFloat = range.lowerBound
          let maxZ: CGFloat = range.upperBound
          if z >= (minZ - tol) && z <= (maxZ + tol) {
            return true
          }
        }
        return false
      }
    }
    // iOS 15-17.1 fallback: depth requires >= wide lens zoom (never 0.5x Ultra Wide)
    return z >= max(1.0, baseWideZoomFactor - tol)
  }

  private func updateRawFormatSelection(pOut: AVCapturePhotoOutput, profile: String) {
    let availableRaw = pOut.availableRawPhotoPixelFormatTypes
    let bayerFmt = availableRaw.first { AVCapturePhotoOutput.isBayerRAWPixelFormat($0) }
    let proRawFmt = availableRaw.first { AVCapturePhotoOutput.isAppleProRAWPixelFormat($0) }

    let chosen: OSType?
    switch profile {
    case "raw", "superraw":
      // Prioritize 14-bit single-frame Bayer RAW before ProRAW (bypasses Apple Smart HDR & Deep Fusion).
      chosen = bayerFmt ?? proRawFmt
    case "proraw":
      chosen = proRawFmt ?? bayerFmt
    default:
      chosen = nil
    }
    wantsRawCapture = (chosen != nil)
    rawPixelFormat = chosen
  }

  private func configureAndStartSession(
    facing: String,
    captureProfile: String,
    highResExport: Bool,
    targetMegapixels: Int = 12,
    videoMode: Bool,
    withAudio: Bool,
    focalStop: CGFloat,
    call: CAPPluginCall
  ) {
    cancelAllPendingCaptures(reason: "CAMERA_RECONFIGURED")
    abortActiveVideoRecordingOnSessionQueue()
    teardownPreparedVideoModeOnSessionQueue()
    sessionGeneration += 1
    let startGen = sessionGeneration
    previewLock.lock()
    latestStartedSessionGen = startGen
    previewLock.unlock()
    isFocusExposureLocked = false
    captureSession?.stopRunning()
    CameraFrameBufferStore.shared.resetFrames()

    let isFront = facing == "user"
    let wantsPhysicalPrime = !isFront && (captureProfile == "raw" || captureProfile == "superraw")
    guard let device = selectCameraDevice(front: isFront, physicalPrime: wantsPhysicalPrime, focalStop: focalStop) else {
      call.reject("CAMERA_UNAVAILABLE")
      return
    }

    let isVirtualMultiCam = (device.deviceType == .builtInTripleCamera
      || device.deviceType == .builtInDualWideCamera
      || device.deviceType == .builtInDualCamera)

    let session = AVCaptureSession()
    session.beginConfiguration()
    session.sessionPreset = .photo

    do {
      let input = try AVCaptureDeviceInput(device: device)
      guard session.canAddInput(input) else {
        session.commitConfiguration()
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      session.addInput(input)

      let vOut = AVCaptureVideoDataOutput()
      vOut.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
      vOut.alwaysDiscardsLateVideoFrames = true
      // Dedicated userInteractive queue so live viewfinder & video capture never contend with sessionQueue.
      vOut.setSampleBufferDelegate(self, queue: videoDataQueue)
      guard session.canAddOutput(vOut) else {
        session.commitConfiguration()
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      session.addOutput(vOut)

      if let conn = vOut.connection(with: .video) {
        if #available(iOS 17.0, *) {
          if conn.isVideoRotationAngleSupported(90) { conn.videoRotationAngle = 90 }
        } else {
          if conn.isVideoOrientationSupported { conn.videoOrientation = .portrait }
        }
        if conn.isVideoMirroringSupported {
          conn.automaticallyAdjustsVideoMirroring = false
          conn.isVideoMirrored = false
        }
      }

      let pOut = AVCapturePhotoOutput()
      guard session.canAddOutput(pOut) else {
        session.commitConfiguration()
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      session.addOutput(pOut)

      self.captureProfile = captureProfile
      self.highResExportEnabled = highResExport
      self.targetMegapixels = targetMegapixels
      self.activeFocalStop = focalStop
      self.usingPhysicalPrimeLens = !isFront && !isVirtualMultiCam

      configurePhotoOutputCapabilities(pOut: pOut, device: device, profile: captureProfile, highRes: highResExport, targetMegapixels: targetMegapixels)
      configureCameraControlsIfSupported(session: session, device: device)
      session.commitConfiguration()

      let hasVirtualUltraWide = !isFront && (device.deviceType == .builtInTripleCamera || device.deviceType == .builtInDualWideCamera)
      let wideBase: CGFloat = hasVirtualUltraWide
        ? CGFloat(device.virtualDeviceSwitchOverVideoZoomFactors.first?.doubleValue ?? 2.0)
        : 1.0
      ensureUltraWideZoomUnblockedIfNeeded(session: session, device: device, pOut: pOut, isFront: isFront, wideBase: wideBase)

      try device.lockForConfiguration()
      let clampedWide = min(device.maxAvailableVideoZoomFactor, max(device.minAvailableVideoZoomFactor, wideBase))
      device.videoZoomFactor = clampedWide
      if device.isFocusModeSupported(.continuousAutoFocus) {
        device.focusMode = .continuousAutoFocus
      }
      if device.isExposureModeSupported(.continuousAutoExposure) {
        device.exposureMode = .continuousAutoExposure
      }
      if device.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) {
        device.whiteBalanceMode = .continuousAutoWhiteBalance
      }
      if device.isLowLightBoostSupported {
        device.automaticallyEnablesLowLightBoostWhenAvailable = true
      }
      if device.activeFormat.isGlobalToneMappingSupported {
        device.isGlobalToneMappingEnabled = false
      }
      device.unlockForConfiguration()

      self.captureSession = session
      self.videoInput = input
      self.videoOutput = vOut
      self.photoOutput = pOut
      self.currentDevice = device
      self.isFrontCamera = isFront
      self.baseWideZoomFactor = wideBase
      self.uiZoomFactor = usingPhysicalPrimeLens ? nativeStopForPhysicalDevice(device) : 1.0

      cameraStateLock.lock()
      sharedCurrentDevice = device
      sharedZoomFactor = Double(self.uiZoomFactor)
      sharedFrontCamera = isFront
      sharedExposureBias = 0.0
      cameraStateLock.unlock()
      videoDataQueue.async { [weak self] in
        self?.smartLightAnalyzer.reset()
      }

      updateRawFormatSelection(pOut: pOut, profile: captureProfile)

      if videoMode {
        applyPreparedVideoModeOnSessionQueue(withAudio: withAudio, fps: 24, autoMotion180: false)
      }

      startMotionTracking()
      session.startRunning()

      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        self.installThermalObserverOnMain()
        self.installHardwareShutterInteractionOnMain()
      }

      call.resolve(buildSessionStartPayload(
        session: session,
        device: device,
        pOut: pOut,
        isFront: isFront,
        wideBase: wideBase
      ))
    } catch {
      session.commitConfiguration()
      call.reject("CAMERA_UNAVAILABLE")
    }
  }

  private func installThermalObserverOnMain() {
    if let obs = self.thermalObserver {
      NotificationCenter.default.removeObserver(obs)
      self.thermalObserver = nil
    }
    self.thermalObserver = NotificationCenter.default.addObserver(
      forName: ProcessInfo.thermalStateDidChangeNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      guard let self else { return }
      self.notifyListeners("cameraThermal", data: [
        "state": Self.thermalStateName(ProcessInfo.processInfo.thermalState),
      ])
    }
    self.notifyListeners("cameraThermal", data: [
      "state": Self.thermalStateName(ProcessInfo.processInfo.thermalState),
    ])
  }

  private func deviceSupportsAppleLog(_ device: AVCaptureDevice?) -> Bool {
    guard #available(iOS 17.0, *), let device else { return false }
    return device.formats.contains { format in
      let dims = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
      return dims.width >= 3840 && format.supportedColorSpaces.contains(.appleLog)
    }
  }

  private func buildSessionStartPayload(
    session: AVCaptureSession,
    device: AVCaptureDevice,
    pOut: AVCapturePhotoOutput,
    isFront: Bool,
    wideBase: CGFloat
  ) -> [String: Any] {
    let hasPhysicalUltraWide = !isFront && (AVCaptureDevice.default(.builtInUltraWideCamera, for: .video, position: .back) != nil)
    let hasVirtualUltraWide = !isFront
      && (device.deviceType == .builtInTripleCamera || device.deviceType == .builtInDualWideCamera)
      && (device.minAvailableVideoZoomFactor < wideBase - 0.05)
    let hasUltraWide = hasVirtualUltraWide || (usingPhysicalPrimeLens && hasPhysicalUltraWide)
    let maxUiZoom = min(5.0, Double(device.maxAvailableVideoZoomFactor / max(wideBase, 0.01)))
    let dims = CMVideoFormatDescriptionGetDimensions(device.activeFormat.formatDescription)
    let portraitW = min(Int(dims.width), Int(dims.height))
    let portraitH = max(Int(dims.width), Int(dims.height))
    let photoPortraitW = activePhotoPortraitWidth > 0 ? activePhotoPortraitWidth : portraitW
    let photoPortraitH = activePhotoPortraitHeight > 0 ? activePhotoPortraitHeight : portraitH

    let availableRaw = pOut.availableRawPhotoPixelFormatTypes
    let bayerAvail = availableRaw.contains { AVCapturePhotoOutput.isBayerRAWPixelFormat($0) }
    let proRawAvail = pOut.isAppleProRAWSupported || availableRaw.contains { AVCapturePhotoOutput.isAppleProRAWPixelFormat($0) }
    let canRebindPhysicalBayerRaw = !isFront
      && (device.deviceType == .builtInTripleCamera
        || device.deviceType == .builtInDualWideCamera
        || device.deviceType == .builtInDualCamera)
      && (AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) != nil)
    let rawAvailable = bayerAvail || proRawAvail || canRebindPhysicalBayerRaw
    let activeProfileStr: String = {
      if wantsRawCapture, let fmt = rawPixelFormat {
        return AVCapturePhotoOutput.isBayerRAWPixelFormat(fmt) ? "superraw" : "proraw"
      }
      return "natural"
    }()

    var supportsControls = false
    var supportsShutterSuppression = false
    if #available(iOS 18.0, *) {
      supportsControls = session.supportsControls
      supportsShutterSuppression = pOut.isShutterSoundSuppressionSupported
    }

    let activeMp = (Double(photoPortraitW) * Double(photoPortraitH) / 1_000_000.0).rounded()
    let maxMp = max(activeMp, sensorMaxPhotoMegapixels)
    let minDur = CMTimeGetSeconds(device.activeFormat.minExposureDuration)
    let maxDur = CMTimeGetSeconds(device.activeFormat.maxExposureDuration)

    return [
      "ultraWideAvailable": hasUltraWide,
      "maxZoom": maxUiZoom,
      "hasFlash": device.hasFlash || isFront,
      "hasTorch": device.hasTorch,
      "frontCamera": isFront,
      "width": portraitW,
      "height": portraitH,
      "photoWidth": photoPortraitW,
      "photoHeight": photoPortraitH,
      "rawAvailable": rawAvailable,
      "bayerRawAvailable": bayerAvail,
      "proRawAvailable": proRawAvail,
      "activeCaptureProfile": activeProfileStr,
      "maxPhotoMegapixels": maxMp,
      "constantColorSupported": constantColorSupported,
      "appleLogSupported": deviceSupportsAppleLog(device),
      "lensFocalLength35mm": computeFocalLength35mm(for: device, uiZoom: Double(self.uiZoomFactor)),
      "minIso": Double(device.activeFormat.minISO),
      "maxIso": Double(device.activeFormat.maxISO),
      "minExposureDurationSec": minDur.isFinite ? minDur : 0.000125,
      "maxExposureDurationSec": maxDur.isFinite ? maxDur : 1.0,
      "supportsCameraControl": supportsControls,
      "supportsShutterSoundSuppression": supportsShutterSuppression,
      "lowLightBoostSupported": device.isLowLightBoostSupported,
      "continuousFocusSupported": device.isFocusModeSupported(.continuousAutoFocus),
      "continuousExposureSupported": device.isExposureModeSupported(.continuousAutoExposure),
      "continuousWhiteBalanceSupported": device.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance),
      "livePhotoSupported": pOut.isLivePhotoCaptureSupported,
      "multiCamSupported": AVCaptureMultiCamSession.isMultiCamSupported,
    ]
  }

  private func selectCameraDevice(front: Bool, physicalPrime: Bool, focalStop: CGFloat) -> AVCaptureDevice? {
    if front {
      let frontTypes: [AVCaptureDevice.DeviceType] = [
        .builtInTrueDepthCamera,
        .builtInWideAngleCamera,
      ]
      let discovery = AVCaptureDevice.DiscoverySession(deviceTypes: frontTypes, mediaType: .video, position: .front)
      return discovery.devices.first ?? AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front)
    }
    if physicalPrime {
      // Bind physical lens directly so 14-bit single-frame Bayer RAW works on ALL iPhones (Pro & Non-Pro).
      let preferred = preferredPhysicalDeviceType(forFocalStop: focalStop)
      if let dev = AVCaptureDevice.default(preferred, for: .video, position: .back) {
        return dev
      }
      if let wide = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) {
        return wide
      }
    }
    let types: [AVCaptureDevice.DeviceType] = [
      .builtInTripleCamera,
      .builtInDualWideCamera,
      .builtInDualCamera,
      .builtInWideAngleCamera,
    ]
    let discovery = AVCaptureDevice.DiscoverySession(deviceTypes: types, mediaType: .video, position: .back)
    return discovery.devices.first
  }

  // MARK: - Live Video / Audio Sample Buffer Delegate (Dedicated videoDataQueue & audioQueue)

  private func convertVideoPixelBufferToHalfIfNeeded(_ pb: CVPixelBuffer) -> CVPixelBuffer {
    let fmt = CVPixelBufferGetPixelFormatType(pb)
    guard fmt == kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange
      || fmt == kCVPixelFormatType_420YpCbCr10BiPlanarFullRange else {
      return pb
    }
    let w = CVPixelBufferGetWidth(pb)
    let h = CVPixelBufferGetHeight(pb)
    guard w > 1, h > 1 else { return pb }
    if videoHalfPool == nil || videoHalfPoolWidth != w || videoHalfPoolHeight != h {
      videoHalfPool = nil
      let attrs: [String: Any] = [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_64RGBAHalf,
        kCVPixelBufferWidthKey as String: w,
        kCVPixelBufferHeightKey as String: h,
        kCVPixelBufferMetalCompatibilityKey as String: true,
        kCVPixelBufferIOSurfacePropertiesKey as String: [:],
      ]
      CVPixelBufferPoolCreate(kCFAllocatorDefault, nil, attrs as CFDictionary, &videoHalfPool)
      videoHalfPoolWidth = w
      videoHalfPoolHeight = h
    }
    guard let pool = videoHalfPool else { return pb }
    var dstOpt: CVPixelBuffer?
    guard CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &dstOpt) == kCVReturnSuccess,
          let dstPB = dstOpt else {
      return pb
    }
    var transferred = false
    if #available(iOS 16.0, *) {
      if vtTransferSessionObj == nil {
        var created: VTPixelTransferSession?
        if VTPixelTransferSessionCreate(allocator: kCFAllocatorDefault, pixelTransferSessionOut: &created) == noErr,
           let created {
          vtTransferSessionObj = created
        }
      }
      if let obj = vtTransferSessionObj {
        let vt = obj as! VTPixelTransferSession
        if VTPixelTransferSessionTransferImage(vt, from: pb, to: dstPB) == noErr {
          transferred = true
        }
      }
    }
    if !transferred {
      if lockedAppleLogActive() {
        let logImg = CIImage(cvPixelBuffer: pb, options: [.colorSpace: NSNull()])
        ciContext.render(logImg, to: dstPB, bounds: CGRect(x: 0, y: 0, width: w, height: h), colorSpace: nil)
      } else {
        let p3Space = CGColorSpace(name: CGColorSpace.displayP3)
          ?? CGColorSpace(name: CGColorSpace.sRGB)
          ?? CGColorSpaceCreateDeviceRGB()
        ciContext.render(CIImage(cvPixelBuffer: pb), to: dstPB, bounds: CGRect(x: 0, y: 0, width: w, height: h), colorSpace: p3Space)
      }
    }
    CVBufferPropagateAttachments(pb, dstPB)
    return dstPB
  }

  func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
    if output is AVCaptureAudioDataOutput {
      recordingStateLock.lock()
      let active = isRecordingActive && !isRecordingPaused
      recordingStateLock.unlock()
      guard active else { return }
      writerQueue.async { [weak self] in
        self?.appendAudioSampleBufferOnWriterQueue(sampleBuffer)
      }
      return
    }

    autoreleasepool {
      if let dev = lockedCurrentDevice() {
        emitTelemetryIfDue(device: dev)
      }

    let convertedPB = CMSampleBufferGetImageBuffer(sampleBuffer).map { convertVideoPixelBufferToHalfIfNeeded($0) }

    recordingStateLock.lock()
    let snapCompletion = pendingVideoSnapshotCompletion
    if snapCompletion != nil {
      pendingVideoSnapshotCompletion = nil
    }
    let shouldWriteVideo = isRecordingActive && !isRecordingPaused && !videoFrameWriteInFlight
    if shouldWriteVideo {
      videoFrameWriteInFlight = true
    }
    recordingStateLock.unlock()

    if let snapCompletion {
      if let pb = convertedPB {
        writerQueue.async { [weak self] in
          self?.captureVideoSnapshotOnWriterQueue(pb, completion: snapCompletion)
        }
      } else {
        snapCompletion(.failure(NSError(domain: "Trouvaille", code: -1, userInfo: [NSLocalizedDescriptionKey: "NO_FRAME_AVAILABLE"])))
      }
    }

    if shouldWriteVideo {
      if let pb = convertedPB {
        let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        writerQueue.async { [weak self] in
          guard let self else { return }
          defer {
            self.recordingStateLock.lock()
            self.videoFrameWriteInFlight = false
            self.recordingStateLock.unlock()
          }
          self.appendVideoPixelBufferOnWriterQueue(pb, pts: pts)
        }
      } else {
        recordingStateLock.lock()
        videoFrameWriteInFlight = false
        recordingStateLock.unlock()
      }
    }

    previewLock.lock()
    let layer = previewLayer
    let pixelSize = previewPixelSize
    let mirror = previewMirror
    let zoom = previewZoom
    let cubeData = previewCube
    let lutTex = previewLutTexture
    let lutSize = previewLutSize
    let vignette = previewVignette
    let halation = previewHalation
    let bloom = previewBloom
    let grain = previewGrain
    let preGrainSoften = previewPreGrainSoften
    let organicClarity = previewOrganicClarity
    let gateWeave = previewGateWeave
    let shutterFlicker = previewShutterFlicker
    let focusPeaking = previewFocusPeaking
    let focusPeakingThreshold = previewFocusPeakingThreshold
    let histogramEnabled = previewHistogramEnabled
    let zebraEnabled = previewZebraEnabled
    let zebraThreshold = previewZebraThreshold
    let ccdMode = previewCcdMode
    let wideColor = previewWideColor
    let smartLightEnabled = previewSmartLightEnabled
    let smartLightScale = previewSmartLightScale
    let tonePad = previewTonePad
    previewFrameCounter &+= 1
    let frameIdx = previewFrameCounter
    previewLock.unlock()

    if let layer, pixelSize.width > 1, pixelSize.height > 1 {
      guard let pixelBuffer = convertedPB else { return }
      CameraFrameBufferStore.shared.updateLivePixelBuffer(pixelBuffer, mirror: mirror, zoom: zoom)
      if histogramEnabled {
        let nowHist = CACurrentMediaTime()
        if nowHist - lastHistogramEmitTime >= 0.15 {
          lastHistogramEmitTime = nowHist
          emitHistogramSample(from: pixelBuffer)
        }
      }

      // Primary 60fps Zero-Copy Metal Compute Pipeline (Display P3 / rgba16Float)
      if let pipeline = metalFilmPipeline,
         let drawable = layer.nextDrawable(),
         let cb = pipeline.commandQueue.makeCommandBuffer() {
        cameraStateLock.lock()
        let curEvBias = sharedExposureBias
        let curMetering = sharedMeteringMode
        let manualExpActive = isManualExposureActive
        let prevHlOffset = highlightSafeOffset
        let prevAppliedBias = lastHighlightAppliedBias
        let prevAppliedTime = lastHighlightBiasAppliedTime
        cameraStateLock.unlock()
        var smartLightUniform = smartLightAnalyzer.sampleAndUpdate(
          pixelBuffer: pixelBuffer,
          enabled: smartLightEnabled,
          scale: smartLightScale,
          manualExposureBias: curEvBias,
          forceAnalyzeForMetering: curMetering == "highlight"
        )
        let isHighDR = (smartLightUniform.z < -0.22) || (smartLightUniform.y > 0.35 && smartLightUniform.z < -0.10)
        cameraStateLock.lock()
        latestIsHighDRScene = isHighDR
        cameraStateLock.unlock()

        if curMetering == "highlight" && !manualExpActive {
          let m = smartLightAnalyzer.latestHighlightMetrics()
          let targetPull = Self.computeHighlightSafePull(p50: m.p50, p99: m.p99, clipRatio: m.clipRatio)
          let alpha: Float = (targetPull < prevHlOffset) ? 0.22 : 0.08
          let nextOffset = prevHlOffset + (targetPull - prevHlOffset) * alpha
          let desiredTotal = curEvBias + nextOffset
          let nowHl = CACurrentMediaTime()
          cameraStateLock.lock()
          highlightSafeOffset = nextOffset
          let shouldApply = (nowHl - prevAppliedTime >= 0.15) && (abs(desiredTotal - prevAppliedBias) >= 0.08)
          if shouldApply {
            lastHighlightBiasAppliedTime = nowHl
            lastHighlightAppliedBias = desiredTotal
          }
          cameraStateLock.unlock()
          if shouldApply {
            sessionQueue.async { [weak self] in
              guard let self,
                    !self.isFocusExposureLocked,
                    let device = self.currentDevice else { return }
              self.cameraStateLock.lock()
              let stillHl = (self.sharedMeteringMode == "highlight") && !self.isManualExposureActive
              self.cameraStateLock.unlock()
              guard stillHl else { return }
              let clamped = min(device.maxExposureTargetBias, max(device.minExposureTargetBias, desiredTotal))
              do {
                try device.lockForConfiguration()
                device.setExposureTargetBias(clamped, completionHandler: nil)
                device.unlockForConfiguration()
              } catch {
                // Ignore transient configuration lock failures.
              }
            }
          }
        }
        // Live viewfinder clarity parity driven by per-stock organicClarity (stays 0.0 on Original).
        smartLightUniform.w = (lutTex != nil) ? Float(organicClarity) : 0.0

        let srcW = Float(CVPixelBufferGetWidth(pixelBuffer))
        let srcH = Float(CVPixelBufferGetHeight(pixelBuffer))
        let dstW = Float(drawable.texture.width)
        let dstH = Float(drawable.texture.height)
        let t = Float(frameIdx)
        let weaveX: Float = gateWeave ? ((sin(t * 0.73) * 0.0018 + cos(t * 1.91) * 0.0010)) : 0.0
        let weaveY: Float = gateWeave ? ((cos(t * 0.61) * 0.0018 + sin(t * 1.47) * 0.0010)) : 0.0
        let flickerEv: Float = shutterFlicker ? ((sin(t * 2.37) * 0.6 + cos(t * 5.13) * 0.4) * 0.022) : 0.0
        let shortEdge = max(1.0, min(dstW, dstH))
        let blurRadiusPx = max(1.2, (shortEdge / 1080.0) * 3.2)

        let uniforms = TrouvailleFilmUniforms(
          srcSize: SIMD2<Float>(srcW, srcH),
          dstSize: SIMD2<Float>(dstW, dstH),
          cropTransform: TrouvailleMetalFilmPipeline.computeAspectFillCropTransform(
            srcW: srcW, srcH: srcH, dstW: dstW, dstH: dstH, residualZoom: Float(zoom)
          ),
          effectsA: SIMD4<Float>(Float(vignette), Float(halation), Float(bloom), Float(grain)),
          effectsB: SIMD4<Float>(
            Float(preGrainSoften),
            focusPeaking ? 1.0 : 0.0,
            Float(focusPeakingThreshold),
            flickerEv
          ),
          motionAndFlags: SIMD4<Float>(weaveX, weaveY, mirror ? 1.0 : 0.0, lutTex != nil ? 1.0 : 0.0),
          extra: SIMD4<Float>(Float(frameIdx % 4096), Float(lutSize), blurRadiusPx, ccdMode ? 1.0 : 0.0),
          smartLight: smartLightUniform,
          finishB: SIMD4<Float>(0.0, 1.0, zebraEnabled ? Float(zebraThreshold) : 0.0, wideColor ? 1.0 : 0.0),
          tonePad: tonePad
        )

        let srcPreviewPixelFormat: MTLPixelFormat =
          CVPixelBufferGetPixelFormatType(pixelBuffer) == kCVPixelFormatType_64RGBAHalf ? .rgba16Float : .bgra8Unorm
        if pipeline.encode(
          sourcePixelBuffer: pixelBuffer,
          destinationTexture: drawable.texture,
          lutTexture: lutTex,
          uniforms: uniforms,
          commandBuffer: cb,
          sourcePixelFormat: srcPreviewPixelFormat
        ) {
          cb.present(drawable)
          cb.commit()
          return
        }
      }

      // Graceful CoreImage Fallback only when Metal pipeline/metallib is unavailable
      renderCoreImagePreviewFallback(
        pixelBuffer: pixelBuffer,
        layer: layer,
        pixelSize: pixelSize,
        mirror: mirror,
        zoom: zoom,
        cubeData: cubeData,
        vignette: vignette,
        halation: halation,
        bloom: bloom,
        grain: grain,
        gateWeave: gateWeave,
        shutterFlicker: shutterFlicker,
        frameIdx: frameIdx
      )
      return
    }

    // Standard JS polling fallback viewfinder (offloaded onto videoDataQueue)
    let now = CACurrentMediaTime()
    cameraStateLock.lock()
    let elapsed = now - lastEncodedTime
    let curZoom = sharedZoomFactor
    let curFront = sharedFrontCamera
    if elapsed >= (1.0 / 30.0) {
      lastEncodedTime = now
    }
    cameraStateLock.unlock()
    if elapsed < (1.0 / 30.0) { return }

    guard let pixelBuffer = convertedPB else { return }

    var ciImage = CIImage(cvPixelBuffer: pixelBuffer)
    let w = ciImage.extent.width
    let h = ciImage.extent.height
    let maxDim = max(w, h)
    if maxDim > 1600 {
      let scale = 1600.0 / maxDim
      ciImage = ciImage.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
    }
    let colorSpace = CGColorSpace(name: CGColorSpace.displayP3)
      ?? CGColorSpace(name: CGColorSpace.sRGB)
      ?? CGColorSpaceCreateDeviceRGB()
    guard let jpeg = ciContext.jpegRepresentation(
      of: ciImage,
      colorSpace: colorSpace,
      options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.80]
    ) else { return }

      CameraFrameBufferStore.shared.updateFrame(
        jpeg: jpeg,
        width: Int(ciImage.extent.width),
        height: Int(ciImage.extent.height),
        zoom: curZoom,
        front: curFront
      )
    }
  }

  private func renderCoreImagePreviewFallback(
    pixelBuffer: CVPixelBuffer,
    layer: CAMetalLayer,
    pixelSize: CGSize,
    mirror: Bool,
    zoom: CGFloat,
    cubeData: Data?,
    vignette: Double,
    halation: Double,
    bloom: Double,
    grain: Double,
    gateWeave: Bool,
    shutterFlicker: Bool,
    frameIdx: UInt64
  ) {
    guard let metalQueue = self.metalQueue,
          let metalCIContext = self.metalCIContext else { return }
    let W = pixelSize.width
    let H = pixelSize.height
    let targetBounds = CGRect(x: 0, y: 0, width: W, height: H)

    var img = CIImage(cvPixelBuffer: pixelBuffer)
    let iw = img.extent.width
    let ih = img.extent.height
    guard iw > 1, ih > 1 else { return }

    if img.extent.origin != .zero {
      img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
    }
    let s = max(W / iw, H / ih) * max(1.0, zoom)
    let tx = (W - iw * s) * 0.5
    let ty = (H - ih * s) * 0.5
    img = img.transformed(by: CGAffineTransform(scaleX: s, y: s).concatenating(CGAffineTransform(translationX: tx, y: ty)))
    img = img.cropped(to: targetBounds)

    if mirror {
      img = img.transformed(by: CGAffineTransform(scaleX: -1, y: 1).translatedBy(x: -W, y: 0))
    }
    if gateWeave {
      let t = Double(frameIdx)
      let dx = CGFloat(sin(t * 0.73) * 0.8 + cos(t * 1.91) * 0.45)
      let dy = CGFloat(cos(t * 0.61) * 0.8 + sin(t * 1.47) * 0.45)
      img = img.clampedToExtent().transformed(by: CGAffineTransform(translationX: dx, y: dy)).cropped(to: targetBounds)
    }
    if shutterFlicker, let expFilter = CIFilter(name: "CIExposureAdjust") {
      let t = Double(frameIdx)
      let ev = (sin(t * 2.37) * 0.6 + cos(t * 5.13) * 0.4) * 0.022
      expFilter.setValue(img, forKey: kCIInputImageKey)
      expFilter.setValue(ev, forKey: "inputEV")
      if let out = expFilter.outputImage { img = out.cropped(to: targetBounds) }
    }
    let colorSpace = CGColorSpace(name: CGColorSpace.displayP3)
      ?? CGColorSpace(name: CGColorSpace.sRGB)
      ?? CGColorSpaceCreateDeviceRGB()
    if let cubeData, let cubeFilter = CIFilter(name: "CIColorCubeWithColorSpace") {
      cubeFilter.setValue(img, forKey: kCIInputImageKey)
      cubeFilter.setValue(33, forKey: "inputCubeDimension")
      cubeFilter.setValue(cubeData, forKey: "inputCubeData")
      cubeFilter.setValue(colorSpace, forKey: "inputColorSpace")
      if let out = cubeFilter.outputImage { img = out }
    }
    if vignette > 0.001, let vigFilter = CIFilter(name: "CIVignette") {
      vigFilter.setValue(img, forKey: kCIInputImageKey)
      vigFilter.setValue(vignette * 0.9, forKey: kCIInputIntensityKey)
      vigFilter.setValue(1.6, forKey: kCIInputRadiusKey)
      if let out = vigFilter.outputImage { img = out.cropped(to: targetBounds) }
    }

    guard let drawable = layer.nextDrawable(),
          let cb = metalQueue.makeCommandBuffer() else { return }
    metalCIContext.render(img, to: drawable.texture, commandBuffer: cb, bounds: targetBounds, colorSpace: colorSpace)
    cb.present(drawable)
    cb.commit()
  }

  // MARK: - AVCapturePhotoCaptureDelegate

  func photoOutput(_ output: AVCapturePhotoOutput, willCapturePhotoFor resolvedSettings: AVCaptureResolvedPhotoSettings) {
    sessionQueue.async { [weak self] in
      guard let self,
            let capture = self.inFlightCapturesByUniqueID[resolvedSettings.uniqueID],
            !capture.isFinished else { return }
      let flashFired = capture.screenFlashFired || resolvedSettings.isFlashEnabled
      DispatchQueue.main.async { [weak self] in
        self?.notifyListeners("shutterExposed", data: [
          "captureId": capture.captureId,
          "flashFired": flashFired,
        ])
      }
    }
  }

  func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
    sessionQueue.async { [weak self] in
      guard let self,
            let capture = self.inFlightCapturesByUniqueID[photo.resolvedSettings.uniqueID],
            !capture.isProcessing,
            !capture.isFinished else { return }

      let flashFired = capture.screenFlashFired || photo.resolvedSettings.isFlashEnabled
      let frontCam = self.isFrontCamera
      let wasRaw = capture.wasRawCapture || photo.isRawPhoto
      let photoMetadata = photo.metadata
      let fallbackFocal35 = self.currentDevice.map { self.computeFocalLength35mm(for: $0, uiZoom: Double(self.uiZoomFactor)) }

      if capture.expectedFrameCount > 1 {
        if error == nil, let frameData = photo.fileDataRepresentation() {
          let evOffset: Float
          if let ae = photo.bracketSettings as? AVCaptureAutoExposureBracketedStillImageSettings {
            evOffset = ae.exposureTargetBias
          } else {
            let idx = min(capture.collectedRawFrames.count, max(0, capture.bracketOffsets.count - 1))
            evOffset = capture.bracketOffsets.isEmpty ? 0.0 : capture.bracketOffsets[idx]
          }
          capture.collectedRawFrames.append((
            data: frameData,
            evOffset: evOffset,
            metadata: photoMetadata,
            flashFired: flashFired
          ))
        }
        if capture.collectedRawFrames.count >= capture.expectedFrameCount {
          capture.isProcessing = true
          if capture.screenFlashFired {
            DispatchQueue.main.async { self.dismissRetinaFlashOverlay() }
          }
          self.releaseFlashExposureLock(for: capture)
          self.finalizeMultiFrameRawCapture(capture: capture, frontCam: frontCam, fallbackFocal35: fallbackFocal35)
        }
        return
      }

      capture.isProcessing = true

      if capture.screenFlashFired {
        DispatchQueue.main.async {
          self.dismissRetinaFlashOverlay()
        }
      }
      self.releaseFlashExposureLock(for: capture)

      if let error {
        self.failCapture(capture, reason: error.localizedDescription)
        return
      }
      guard let rawData = photo.fileDataRepresentation() else {
        self.failCapture(capture, reason: "Couldn’t decode captured photo.")
        return
      }

      let capturedDepthData: AVDepthData? = (!wasRaw && capture.expectedFrameCount == 1) ? photo.depthData : nil

      self.processCapturedPhoto(
        capture: capture,
        rawData: rawData,
        photoMetadata: photoMetadata,
        wasRaw: wasRaw,
        flashFired: flashFired,
        frontCam: frontCam,
        fallbackFocal35: fallbackFocal35,
        preFusedSdr: nil,
        preFusedGainMap: nil,
        depthData: capturedDepthData
      )
    }
  }

  func photoOutput(_ output: AVCapturePhotoOutput, didFinishCaptureFor resolvedSettings: AVCaptureResolvedPhotoSettings, error: Error?) {
    sessionQueue.async { [weak self] in
      guard let self,
            let capture = self.inFlightCapturesByUniqueID[resolvedSettings.uniqueID],
            !capture.isProcessing,
            !capture.isFinished else { return }

      if capture.expectedFrameCount > 1 {
        capture.isProcessing = true
        if capture.screenFlashFired {
          DispatchQueue.main.async { self.dismissRetinaFlashOverlay() }
        }
        self.releaseFlashExposureLock(for: capture)
        if !capture.collectedRawFrames.isEmpty {
          let frontCam = self.isFrontCamera
          let fallbackFocal35 = self.currentDevice.map { self.computeFocalLength35mm(for: $0, uiZoom: Double(self.uiZoomFactor)) }
          self.finalizeMultiFrameRawCapture(capture: capture, frontCam: frontCam, fallbackFocal35: fallbackFocal35)
        } else {
          self.failCapture(capture, reason: error?.localizedDescription ?? "RAW burst capture returned no frames.")
        }
      } else if let error {
        self.failCapture(capture, reason: error.localizedDescription)
      }
    }
  }

  func photoOutput(
    _ output: AVCapturePhotoOutput,
    didFinishRecordingLivePhotoMovieForEventualFileAt outputFileURL: URL,
    resolvedSettings: AVCaptureResolvedPhotoSettings
  ) {
    sessionQueue.async { [weak self] in
      guard let self,
            let captureId = self.pendingLivePhotoByUniqueID[resolvedSettings.uniqueID] else { return }
      DispatchQueue.main.async { [weak self] in
        self?.notifyListeners("livePhotoRecordingEnded", data: [
          "captureId": captureId,
        ])
      }
    }
  }

  func photoOutput(
    _ output: AVCapturePhotoOutput,
    didFinishProcessingLivePhotoToMovieFileAt outputFileURL: URL,
    duration: CMTime,
    photoDisplayTime: CMTime,
    resolvedSettings: AVCaptureResolvedPhotoSettings,
    error: Error?
  ) {
    sessionQueue.async { [weak self] in
      guard let self else { return }
      let captureId = self.pendingLivePhotoByUniqueID.removeValue(forKey: resolvedSettings.uniqueID)
        ?? outputFileURL.deletingPathExtension().lastPathComponent.replacingOccurrences(of: "-live", with: "")
      let valid = (error == nil) && FileManager.default.fileExists(atPath: outputFileURL.path)
      let webPath = "trouvaille-cam://media/photos/\(outputFileURL.lastPathComponent)"
      let dispSec = CMTimeGetSeconds(photoDisplayTime)
      var data: [String: Any] = [
        "captureId": captureId,
        "livePhotoVideoUri": valid ? outputFileURL.absoluteString : "",
        "livePhotoWebPath": valid ? webPath : "",
        "failed": !valid,
      ]
      if dispSec.isFinite && dispSec >= 0 {
        data["photoDisplayTimeSec"] = dispSec
      }
      DispatchQueue.main.async { [weak self] in
        self?.notifyListeners("livePhotoMovieReady", data: data)
      }
    }
  }

  private func finalizeMultiFrameRawCapture(
    capture: InFlightCapture,
    frontCam: Bool,
    fallbackFocal35: Double?
  ) {
    var frames = capture.collectedRawFrames
    capture.collectedRawFrames.removeAll()
    guard !frames.isEmpty else {
      failCapture(capture, reason: "RAW burst capture returned no frames.")
      return
    }
    let fallbackRefIdx = frames.indices.min { abs(frames[$0].evOffset) < abs(frames[$1].evOffset) } ?? 0
    let fallbackData = frames[fallbackRefIdx].data
    let fallbackMeta = frames[fallbackRefIdx].metadata
    let fallbackFlash = frames[fallbackRefIdx].flashFired
    let frameMetaList = frames.map { (metadata: $0.metadata, flashFired: $0.flashFired) }
    var fusionInput: [(data: Data, evOffset: Float)] = (frames.count >= 2)
      ? frames.map { (data: $0.data, evOffset: $0.evOffset) }
      : []
    // Drop array immediately so per-frame DNG buffers inside fusionInput release progressively.
    frames.removeAll()

    processingQueue.async { [weak self] in
      guard let self else { return }
      let p3Space = CGColorSpace(name: CGColorSpace.displayP3)
        ?? CGColorSpace(name: CGColorSpace.sRGB)
        ?? CGColorSpaceCreateDeviceRGB()

      self.ciContext.clearCaches()
      self.metalFilmPipeline?.flushTextureCache()

      let hasHeadroom: Bool = {
        if #available(iOS 13.0, *) {
          let threshold: UInt64 = ProcessInfo.processInfo.physicalMemory < 5_500_000_000 ? 500_000_000 : 350_000_000
          return UInt64(os_proc_available_memory()) >= threshold
        }
        return true
      }()

      if fusionInput.count >= 2,
         hasHeadroom,
         let fusion = self.rawFusionPipeline,
         let metalCI = self.metalCIContext {
        let fusedOpt = fusion.fuseAndToneMap(
          rawFrames: &fusionInput,
          applyGeometry: { img in
            Self.applyCaptureGeometry(
              to: img,
              crop: capture.cropRect,
              rotationDeg: capture.rotation,
              mirror: capture.mirror
            )
          },
          metalCIContext: metalCI,
          p3Space: p3Space
        )
        fusionInput.removeAll()
        self.ciContext.clearCaches()
        if let fused = fusedOpt {
          let refMeta = frameMetaList.indices.contains(fused.referenceIndex)
            ? frameMetaList[fused.referenceIndex]
            : (metadata: fallbackMeta, flashFired: fallbackFlash)
          self.processCapturedPhoto(
            capture: capture,
            rawData: fallbackData,
            photoMetadata: refMeta.metadata,
            wasRaw: true,
            flashFired: refMeta.flashFired,
            frontCam: frontCam,
            fallbackFocal35: fallbackFocal35,
            preFusedSdr: fused.sdrImage,
            preFusedGainMap: fused.gainMap
          )
          return
        }
      }

      fusionInput.removeAll()
      // Seamless fallback to single-frame Bayer RAW on the 0 EV reference frame
      self.processCapturedPhoto(
        capture: capture,
        rawData: fallbackData,
        photoMetadata: fallbackMeta,
        wasRaw: true,
        flashFired: fallbackFlash,
        frontCam: frontCam,
        fallbackFocal35: fallbackFocal35,
        preFusedSdr: nil,
        preFusedGainMap: nil
      )
    }
  }

  private func processCapturedPhoto(
    capture: InFlightCapture,
    rawData: Data,
    photoMetadata: [String: Any],
    wasRaw: Bool,
    flashFired: Bool,
    frontCam: Bool,
    fallbackFocal35: Double?,
    preFusedSdr: CIImage?,
    preFusedGainMap: CIImage?,
    depthData: AVDepthData? = nil
  ) {
    self.processingQueue.async { [weak self] in
        guard let self else { return }
        let p3Space = CGColorSpace(name: CGColorSpace.displayP3)
          ?? CGColorSpace(name: CGColorSpace.sRGB)
          ?? CGColorSpaceCreateDeviceRGB()
        let safeCaptureId = Self.sanitizedFileId(capture.captureId)

        let isFullSensorCrop: Bool = {
          guard let c = capture.cropRect, c.width > 0.001, c.height > 0.001 else { return true }
          return c.width >= 0.985 && c.height >= 0.985
        }()
        let canUseUntouchedFastPath = !wasRaw && preFusedSdr == nil && !capture.mirror && capture.rotation == 0 && isFullSensorCrop

        var masterData: Data?
        var actualFormat = "heic"
        var fileExt = "heic"
        var outW = 0
        var outH = 0
        var previewJpeg: Data?
        var visionImg: CIImage?

        if canUseUntouchedFastPath {
          // Fast-Path Untouched Master: zero CIImage decode, zero re-encode (<15ms).
          // Preserves 100% of 12/24/48MP pixels, Display P3, {Exif}, {GPS}, {MakerApple}, and Apple HDR Gain Map.
          masterData = rawData
          if let src = CGImageSourceCreateWithData(rawData as CFData, nil) {
            let info = Self.inspectImageSource(src)
            actualFormat = info.format
            fileExt = info.ext
            outW = info.width
            outH = info.height

            let thumbOpts: [CFString: Any] = [
              kCGImageSourceCreateThumbnailFromImageAlways: true,
              kCGImageSourceThumbnailMaxPixelSize: 1440,
              kCGImageSourceCreateThumbnailWithTransform: true,
              kCGImageSourceShouldCacheImmediately: true,
            ]
            if let thumbCG = CGImageSourceCreateThumbnailAtIndex(src, 0, thumbOpts as CFDictionary) {
              let thumbCI = CIImage(cgImage: thumbCG)
              visionImg = thumbCI
              previewJpeg = self.ciContext.jpegRepresentation(
                of: thumbCI,
                colorSpace: p3Space,
                options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.86]
              )
            }
          }
          if previewJpeg == nil || outW <= 0 || outH <= 0 {
            if let fallbackImg = CIImage(data: rawData, options: [.applyOrientationProperty: true]) {
              let norm = fallbackImg.transformed(by: CGAffineTransform(translationX: -fallbackImg.extent.minX, y: -fallbackImg.extent.minY))
              if outW <= 0 || outH <= 0 {
                outW = Int(round(norm.extent.width))
                outH = Int(round(norm.extent.height))
              }
              if let sidecar = self.makePreviewSidecar(from: norm, maxEdge: 1440, quality: 0.86, colorSpace: p3Space) {
                previewJpeg = sidecar.jpeg
                visionImg = sidecar.previewCI
              }
            }
          }
        } else {
          // Full-Res Gain-Map-Preserving Cropped / Mirrored / Rotated / RAW / Multi-Frame Fused Master (ZERO maxEdge downscale!).
          var baseImg: CIImage
          var transformedGainMap: CIImage?
          if let fusedSdr = preFusedSdr {
            baseImg = fusedSdr
            transformedGainMap = preFusedGainMap
          } else {
            let decodedImg: CIImage?
            if wasRaw {
              if let rawFilter = CIRAWFilter(imageData: rawData, identifierHint: "com.adobe.raw-image") {
                // Soft organic RAW decode for film-grade latitude without ISP oversharpening halos.
                rawFilter.boostAmount = 0.25
                rawFilter.sharpnessAmount = 0.15
                rawFilter.luminanceNoiseReductionAmount = 0.14
                rawFilter.colorNoiseReductionAmount = 0.58
                rawFilter.isLensCorrectionEnabled = true
                rawFilter.extendedDynamicRangeAmount = 0.0
                if rawFilter.isLocalToneMapSupported {
                  rawFilter.localToneMapAmount = 0.25
                }
                decodedImg = rawFilter.outputImage
              } else {
                decodedImg = CIImage(data: rawData, options: [.applyOrientationProperty: true])
              }
            } else {
              decodedImg = CIImage(data: rawData, options: [.applyOrientationProperty: true])
            }
            guard let baseDecoded = decodedImg else {
              self.sessionQueue.async { self.failCapture(capture, reason: "Couldn’t decode captured photo.") }
              return
            }

            baseImg = Self.applyCaptureGeometry(
              to: baseDecoded,
              crop: capture.cropRect,
              rotationDeg: capture.rotation,
              mirror: capture.mirror
            )

            if #available(iOS 17.0, *) {
              if let rawGainMap = Self.loadBestGainMap(fromData: rawData) {
                transformedGainMap = Self.applyCaptureGeometry(
                  to: rawGainMap,
                  crop: capture.cropRect,
                  rotationDeg: capture.rotation,
                  mirror: capture.mirror
                )
              } else if wasRaw,
                        let fusion = self.rawFusionPipeline,
                        let metalCI = self.metalCIContext {
                // Synthesize authentic quarter-res HDR Gain Map from single-frame linear RAW headroom
                transformedGainMap = autoreleasepool {
                  guard let hdrFilter = CIRAWFilter(imageData: rawData, identifierHint: "com.adobe.raw-image") else {
                    return nil
                  }
                  hdrFilter.boostAmount = 0.0
                  hdrFilter.sharpnessAmount = 0.0
                  hdrFilter.luminanceNoiseReductionAmount = 0.0
                  hdrFilter.colorNoiseReductionAmount = 0.45
                  hdrFilter.isLensCorrectionEnabled = true
                  hdrFilter.extendedDynamicRangeAmount = 1.0
                  if hdrFilter.isLocalToneMapSupported {
                    hdrFilter.localToneMapAmount = 0.0
                  }
                  guard let hdrOut = hdrFilter.outputImage else { return nil }
                  let hdrGeo = Self.applyCaptureGeometry(
                    to: hdrOut,
                    crop: capture.cropRect,
                    rotationDeg: capture.rotation,
                    mirror: capture.mirror
                  )
                  return fusion.synthesizeGainMap(
                    fromLinearHDR: hdrGeo,
                    sdrImage: baseImg,
                    metalCIContext: metalCI,
                    p3Space: p3Space
                  )
                }
              }
            }
          }

          outW = Int(round(baseImg.extent.width))
          outH = Int(round(baseImg.extent.height))

          var sourceMeta = photoMetadata
          if let src = CGImageSourceCreateWithData(rawData as CFData, nil),
             let fileProps = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [String: Any] {
            for (k, v) in fileProps where sourceMeta[k] == nil {
              sourceMeta[k] = v
            }
          }
          let mergedMeta = Self.buildPreservedMetadata(
            sourceMetadata: sourceMeta,
            stockName: capture.stockName,
            width: outW,
            height: outH,
            preserveHdrMetadata: transformedGainMap != nil
          )
          baseImg = baseImg.settingProperties(mergedMeta)

          let targetFmt = capture.format == "jpeg" ? "jpeg" : "heic"
          let encQuality = Self.effectiveEncodingQuality(format: targetFmt, requested: capture.quality)
          if let encoded = self.encodeImageWithGainMap(
            image: baseImg,
            gainMap: transformedGainMap,
            format: targetFmt,
            quality: encQuality,
            colorSpace: p3Space
          ) {
            masterData = encoded.data
            actualFormat = encoded.format
            fileExt = encoded.ext
          }

          if let sidecar = self.makePreviewSidecar(from: baseImg, maxEdge: 1440, quality: 0.86, colorSpace: p3Space) {
            previewJpeg = sidecar.jpeg
            visionImg = CIImage(data: sidecar.jpeg) ?? sidecar.previewCI
          } else {
            visionImg = baseImg
          }
          self.ciContext.clearCaches()
        }

        guard let finalMasterData = masterData else {
          self.sessionQueue.async { self.failCapture(capture, reason: "Couldn’t encode captured photo.") }
          return
        }

        // Write non-destructive dual files: full-res master + lightweight 1440px Display P3 preview sidecar + optional depth map.
        var masterFileUri: String?
        var previewWebPath: String?
        var rawFileUri: String?
        var depthFileUri: String?
        if let dir = try? trouvailleDocumentsSubdir("photos") {
          let masterURL = dir.appendingPathComponent("\(safeCaptureId)-master.\(fileExt)")
          do {
            try finalMasterData.write(to: masterURL, options: .atomic)
            masterFileUri = masterURL.absoluteString
          } catch {
            self.sessionQueue.async { self.failCapture(capture, reason: "Couldn’t write master photo to disk.") }
            return
          }

          if wasRaw {
            let rawURL = dir.appendingPathComponent("\(safeCaptureId)-raw.dng")
            if (try? rawData.write(to: rawURL, options: .atomic)) != nil {
              rawFileUri = rawURL.absoluteString
            }
          }

          if let depthData,
             let depthPng = self.encodeNormalizedDepthMapPng(
               from: depthData,
               metadata: photoMetadata,
               crop: capture.cropRect,
               rotationDeg: capture.rotation,
               mirror: capture.mirror,
               expectedPortrait: outH > outW
             ) {
            let depthURL = dir.appendingPathComponent("\(safeCaptureId)-depth.png")
            if (try? depthPng.write(to: depthURL, options: .atomic)) != nil {
              depthFileUri = depthURL.absoluteString
            }
          }

          if let previewBytes = previewJpeg {
            let previewFilename = "\(safeCaptureId)-preview.jpg"
            let previewURL = dir.appendingPathComponent(previewFilename)
            if (try? previewBytes.write(to: previewURL, options: .atomic)) != nil {
              previewWebPath = "trouvaille-cam://media/photos/\(previewFilename)"
            }
          }
        }

        // Never store multi-MB full-res master bytes in CameraFrameBufferStore RAM (prevents Jetsam OOM).
        let resolvedPhotoUrl: String
        if let previewWebPath {
          resolvedPhotoUrl = previewWebPath
        } else if let previewBytes = previewJpeg {
          let fallbackId = CameraFrameBufferStore.shared.storePhoto(data: previewBytes, contentType: "image/jpeg")
          resolvedPhotoUrl = "trouvaille-cam://photo/\(fallbackId)"
        } else {
          resolvedPhotoUrl = masterFileUri ?? ""
        }

        let exifSummary = Self.extractExifSummary(from: photoMetadata, fallbackFocal35: fallbackFocal35)

        var payload: [String: Any] = [
          "captureId": capture.captureId,
          "photoUrl": resolvedPhotoUrl,
          "width": outW,
          "height": outH,
          "flashFired": flashFired,
          "frontCamera": frontCam,
          "rotation": capture.rotation,
          "format": actualFormat,
          "isRaw": wasRaw,
        ]
        if let masterFileUri {
          payload["photoFileUri"] = masterFileUri
          payload["masterFileUri"] = masterFileUri
        }
        if let rawFileUri {
          payload["rawFileUri"] = rawFileUri
        }
        if let depthFileUri {
          payload["depthFileUri"] = depthFileUri
        }
        if let c = capture.cropRect, c.width > 0.001, c.height > 0.001 {
          payload["captureCrop"] = [
            "x": Double(c.origin.x),
            "y": Double(c.origin.y),
            "width": Double(c.size.width),
            "height": Double(c.size.height),
          ]
        }
        payload["captureRotation"] = capture.rotation
        payload["captureMirror"] = capture.mirror
        if let previewWebPath {
          payload["photoWebPath"] = previewWebPath
          payload["previewWebPath"] = previewWebPath
        }
        if capture.usedConstantColor {
          payload["constantColor"] = true
        }
        if capture.expectsLivePhoto {
          payload["livePhotoPending"] = true
        }
        if !exifSummary.isEmpty { payload["exif"] = exifSummary }

        if capture.asyncMask {
          // Resolve shutter immediately so street bursts never wait on Vision segmentation!
          self.resolveCapture(capture, payload: payload)
          guard let maskSource = visionImg else { return }
          let capId = capture.captureId
          self.visionQueue.async { [weak self] in
            guard let self else { return }
            guard let seg = self.generateSubjectMask(for: maskSource, outputWidth: outW, outputHeight: outH) else { return }
            let maskId = CameraFrameBufferStore.shared.storePhoto(data: seg.jpeg, contentType: "image/jpeg")
            let maskUrl = "trouvaille-cam://photo/\(maskId)"
            var maskFileUri = ""
            if let dir = try? trouvailleDocumentsSubdir("photos") {
              let maskURL = dir.appendingPathComponent("\(safeCaptureId)-mask.jpg")
              if (try? seg.jpeg.write(to: maskURL, options: .atomic)) != nil {
                maskFileUri = maskURL.absoluteString
              }
            }
            DispatchQueue.main.async { [weak self] in
              self?.notifyListeners("subjectMaskReady", data: [
                "captureId": capId,
                "maskUrl": maskUrl,
                "maskFileUri": maskFileUri,
                "faceCount": seg.faceCount,
              ])
            }
          }
        } else {
          if let maskSource = visionImg,
             let seg = self.generateSubjectMask(for: maskSource, outputWidth: outW, outputHeight: outH) {
            let maskId = CameraFrameBufferStore.shared.storePhoto(data: seg.jpeg, contentType: "image/jpeg")
            payload["maskUrl"] = "trouvaille-cam://photo/\(maskId)"
            payload["faceCount"] = seg.faceCount
            if let dir = try? trouvailleDocumentsSubdir("photos") {
              let maskURL = dir.appendingPathComponent("\(safeCaptureId)-mask.jpg")
              if (try? seg.jpeg.write(to: maskURL, options: .atomic)) != nil {
                payload["maskFileUri"] = maskURL.absoluteString
              }
            }
          }
          self.resolveCapture(capture, payload: payload)
        }
    }
  }

  private func encodeNormalizedDepthMapPng(
    from depthData: AVDepthData,
    metadata: [String: Any],
    crop: CGRect?,
    rotationDeg: Int,
    mirror: Bool,
    expectedPortrait: Bool? = nil
  ) -> Data? {
    var oriented: AVDepthData
    if let orientNum = metadata[kCGImagePropertyOrientation as String] as? NSNumber,
       let cgOrient = CGImagePropertyOrientation(rawValue: orientNum.uint32Value) {
      oriented = depthData.applyingExifOrientation(cgOrient)
    } else {
      oriented = depthData
    }
    if let expPortrait = expectedPortrait {
      let mapW = CVPixelBufferGetWidth(oriented.depthDataMap)
      let mapH = CVPixelBufferGetHeight(oriented.depthDataMap)
      if mapW > 0, mapH > 0, (mapH > mapW) != expPortrait {
        oriented = oriented.applyingExifOrientation(.right)
      }
    }
    let disparity: AVDepthData
    if oriented.depthDataType == kCVPixelFormatType_DisparityFloat32 {
      disparity = oriented
    } else {
      disparity = oriented.converting(toDepthDataType: kCVPixelFormatType_DisparityFloat32)
    }
    let pb = disparity.depthDataMap
    guard CVPixelBufferLockBaseAddress(pb, .readOnly) == kCVReturnSuccess else { return nil }
    defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }

    let w = CVPixelBufferGetWidth(pb)
    let h = CVPixelBufferGetHeight(pb)
    let bpr = CVPixelBufferGetBytesPerRow(pb)
    guard w >= 8, h >= 8, let base = CVPixelBufferGetBaseAddress(pb) else { return nil }
    let floatsPerRow = bpr / MemoryLayout<Float32>.stride
    let ptr = base.assumingMemoryBound(to: Float32.self)

    var samples: [Float] = []
    samples.reserveCapacity((w / 2 + 1) * (h / 2 + 1))
    for y in stride(from: 0, to: h, by: 2) {
      let row = y * floatsPerRow
      for x in stride(from: 0, to: w, by: 2) {
        let v = ptr[row + x]
        if v.isFinite && v > 0.0001 {
          samples.append(v)
        }
      }
    }
    guard samples.count >= 16 else { return nil }
    samples.sort()
    let p02 = samples[Int(Double(samples.count - 1) * 0.02)]
    let p50 = samples[samples.count / 2]
    let p98 = samples[Int(Double(samples.count - 1) * 0.98)]
    let span = max(p98 - p02, 1e-4)

    var bytes = [UInt8](repeating: 0, count: w * h)
    for y in 0..<h {
      let row = y * floatsPerRow
      // CVPixelBuffer row 0 is top-down while CIImage(bitmapData:) row 0 is bottom-up; flip Y so depth aligns 1:1 with the photo.
      let dstRow = (h - 1 - y) * w
      for x in 0..<w {
        let rawV = ptr[row + x]
        let v = (rawV.isFinite && rawV > 0.0001) ? rawV : p50
        let norm = max(0.0, min(1.0, (v - p02) / span))
        bytes[dstRow + x] = UInt8((norm * 255.0).rounded())
      }
    }

    let bitmap = Data(bytes)
    let grayCI = CIImage(
      bitmapData: bitmap,
      bytesPerRow: w,
      size: CGSize(width: w, height: h),
      format: .L8,
      colorSpace: CGColorSpaceCreateDeviceGray()
    )
    let geo = Self.applyCaptureGeometry(to: grayCI, crop: crop, rotationDeg: rotationDeg, mirror: mirror)
    let srgbSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
    return ciContext.pngRepresentation(of: geo, format: .RGBA8, colorSpace: srgbSpace, options: [:])
  }

  private static func sanitizedFileId(_ raw: String) -> String {
    let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
    let filtered = raw.unicodeScalars.filter { allowed.contains($0) }
    let clean = String(String.UnicodeScalarView(filtered).prefix(96))
    return clean.isEmpty ? UUID().uuidString.lowercased() : clean
  }

  private static func inspectImageSource(_ src: CGImageSource) -> (
    width: Int,
    height: Int,
    format: String,
    ext: String,
    properties: [String: Any]?,
    hasGainMap: Bool
  ) {
    let uti = (CGImageSourceGetType(src) as String?)?.lowercased() ?? ""
    let format: String
    let ext: String
    if uti.contains("heic") || uti.contains("heif") {
      format = "heic"
      ext = "heic"
    } else if uti.contains("png") {
      format = "png"
      ext = "png"
    } else {
      format = "jpeg"
      ext = "jpg"
    }
    let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [String: Any]
    var w = (props?[kCGImagePropertyPixelWidth as String] as? NSNumber)?.intValue ?? 0
    var h = (props?[kCGImagePropertyPixelHeight as String] as? NSNumber)?.intValue ?? 0
    let orient = (props?[kCGImagePropertyOrientation as String] as? NSNumber)?.intValue
      ?? ((props?[kCGImagePropertyTIFFDictionary as String] as? [String: Any])?[kCGImagePropertyTIFFOrientation as String] as? NSNumber)?.intValue
      ?? 1
    if orient >= 5 && orient <= 8 {
      swap(&w, &h)
    }
    var hasGainMap = (CGImageSourceCopyAuxiliaryDataInfoAtIndex(src, 0, kCGImageAuxiliaryDataTypeHDRGainMap) != nil)
    if !hasGainMap, #available(iOS 18.0, *) {
      hasGainMap = (CGImageSourceCopyAuxiliaryDataInfoAtIndex(src, 0, kCGImageAuxiliaryDataTypeISOGainMap) != nil)
    }
    return (w, h, format, ext, props, hasGainMap)
  }

  /// Caps 10-bit HEIC lossy quality to Apple's perceptual sweet spot (~0.88, ~2.3-2.8 MB on 12MP)
  /// so invisible high-ISO shot noise doesn't bloat files to 6-7 MB while keeping JPEG untouched.
  private static func effectiveEncodingQuality(format: String, requested: CGFloat) -> CGFloat {
    let clamped = max(0.5, min(1.0, requested))
    let reqFmt = (format == "jpg") ? "jpeg" : format.lowercased()
    if reqFmt == "heic" {
      if clamped >= 0.92 { return 0.88 }
      return min(0.90, clamped)
    }
    return clamped
  }

  @available(iOS 17.0, *)
  private static func loadBestGainMap(fromData data: Data) -> CIImage? {
    if let hdr = CIImage(data: data, options: [.applyOrientationProperty: true, .auxiliaryHDRGainMap: true]) {
      return hdr
    }
    if #available(iOS 18.0, *),
       let src = CGImageSourceCreateWithData(data as CFData, nil) {
      return extractIsoGainMap(from: src)
    }
    return nil
  }

  @available(iOS 17.0, *)
  private static func loadBestGainMap(fromURL url: URL) -> CIImage? {
    if let hdr = CIImage(contentsOf: url, options: [.applyOrientationProperty: true, .auxiliaryHDRGainMap: true]) {
      return hdr
    }
    if #available(iOS 18.0, *),
       let src = CGImageSourceCreateWithURL(url as CFURL, nil) {
      return extractIsoGainMap(from: src)
    }
    return nil
  }

  @available(iOS 18.0, *)
  private static func extractIsoGainMap(from src: CGImageSource) -> CIImage? {
    guard let aux = CGImageSourceCopyAuxiliaryDataInfoAtIndex(src, 0, kCGImageAuxiliaryDataTypeISOGainMap) as? [String: Any],
          let bitmapData = aux[kCGImageAuxiliaryDataInfoData as String] as? Data,
          let desc = aux[kCGImageAuxiliaryDataInfoDataDescription as String] as? [String: Any],
          let w = (desc[kCGImagePropertyWidth as String] as? NSNumber)?.intValue,
          let h = (desc[kCGImagePropertyHeight as String] as? NSNumber)?.intValue,
          let bpr = (desc[kCGImagePropertyBytesPerRow as String] as? NSNumber)?.intValue,
          w > 0, h > 0, bpr >= w, bitmapData.count >= bpr * h else {
      return nil
    }
    let format: CIFormat = (bpr >= w * 4) ? .RGBA8 : .L8
    let cs = (format == .RGBA8) ? (CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()) : CGColorSpaceCreateDeviceGray()
    var img = CIImage(
      bitmapData: bitmapData,
      bytesPerRow: bpr,
      size: CGSize(width: w, height: h),
      format: format,
      colorSpace: cs
    )
    if let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [String: Any] {
      let orient = (props[kCGImagePropertyOrientation as String] as? NSNumber)?.intValue
        ?? ((props[kCGImagePropertyTIFFDictionary as String] as? [String: Any])?[kCGImagePropertyTIFFOrientation as String] as? NSNumber)?.intValue
        ?? 1
      if orient != 1 {
        img = img.oriented(forExifOrientation: Int32(orient))
      }
    }
    return img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
  }

  private static func applyCaptureGeometry(
    to input: CIImage,
    crop: CGRect?,
    rotationDeg: Int,
    mirror: Bool
  ) -> CIImage {
    var img = input.transformed(by: CGAffineTransform(translationX: -input.extent.minX, y: -input.extent.minY))
    if let c = crop, c.width > 0.001, c.height > 0.001 {
      let e = img.extent
      let cx = max(0.0, min(1.0, c.origin.x))
      let cy = max(0.0, min(1.0, c.origin.y))
      let cw = max(0.001, min(1.0 - cx, c.size.width))
      let ch = max(0.001, min(1.0 - cy, c.size.height))
      let rect = CGRect(
        x: e.minX + cx * e.width,
        y: e.minY + (1.0 - cy - ch) * e.height,
        width: cw * e.width,
        height: ch * e.height
      ).integral.intersection(e)
      if !rect.isEmpty {
        img = img.cropped(to: rect)
      }
    }
    if rotationDeg != 0 {
      img = img.transformed(by: CGAffineTransform(rotationAngle: CGFloat(rotationDeg) * .pi / 180.0))
    }
    if mirror {
      img = img.transformed(by: CGAffineTransform(scaleX: -1, y: 1))
    }
    return img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
  }

  private static func scaleImageLanczos(_ input: CIImage, scale: CGFloat) -> CIImage {
    guard scale > 0.001 && scale < 0.9995 else { return input }
    if let lanczos = CIFilter(name: "CILanczosScaleTransform") {
      lanczos.setValue(input, forKey: kCIInputImageKey)
      lanczos.setValue(scale, forKey: kCIInputScaleKey)
      lanczos.setValue(1.0, forKey: kCIInputAspectRatioKey)
      if let scaled = lanczos.outputImage {
        return scaled.transformed(by: CGAffineTransform(translationX: -scaled.extent.minX, y: -scaled.extent.minY))
      }
    }
    let scaled = input.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
    return scaled.transformed(by: CGAffineTransform(translationX: -scaled.extent.minX, y: -scaled.extent.minY))
  }

  private func makePreviewSidecar(
    from image: CIImage,
    maxEdge: CGFloat,
    quality: CGFloat,
    colorSpace: CGColorSpace
  ) -> (jpeg: Data, previewCI: CIImage)? {
    let norm = image.transformed(by: CGAffineTransform(translationX: -image.extent.minX, y: -image.extent.minY))
    let longest = max(norm.extent.width, norm.extent.height)
    let previewCI = (maxEdge > 0 && longest > maxEdge)
      ? Self.scaleImageLanczos(norm, scale: maxEdge / longest)
      : norm
    let opts: [CIImageRepresentationOption: Any] = [
      CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): quality
    ]
    guard let jpeg = ciContext.jpegRepresentation(of: previewCI, colorSpace: colorSpace, options: opts),
          !jpeg.isEmpty else {
      return nil
    }
    return (jpeg, previewCI)
  }

  private func encodeImageWithGainMap(
    image: CIImage,
    gainMap: CIImage?,
    format: String,
    quality: CGFloat,
    colorSpace: CGColorSpace
  ) -> (data: Data, format: String, ext: String, uti: String, preservedGainMap: Bool)? {
    let reqFmt = (format == "jpg") ? "jpeg" : format
    let clampedQ = Self.effectiveEncodingQuality(format: reqFmt, requested: quality)

    if reqFmt == "png" {
      if let pngData = ciContext.pngRepresentation(of: image, format: .RGBA8, colorSpace: colorSpace, options: [:]),
         !pngData.isEmpty {
        return (pngData, "png", "png", UTType.png.identifier, false)
      }
      return nil
    }

    var opts: [CIImageRepresentationOption: Any] = [
      CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): clampedQ
    ]
    var attachedGainMap = false
    if #available(iOS 17.0, *), let gm = gainMap {
      opts[.hdrGainMapImage] = gm
      attachedGainMap = true
    }

    if reqFmt == "heic" {
      if attachedGainMap {
        if #available(iOS 18.0, *) {
          if let heif10 = try? ciContext.heif10Representation(of: image, colorSpace: colorSpace, options: opts),
             !heif10.isEmpty,
             let src = CGImageSourceCreateWithData(heif10 as CFData, nil),
             (CGImageSourceCopyAuxiliaryDataInfoAtIndex(src, 0, kCGImageAuxiliaryDataTypeHDRGainMap) != nil
              || CGImageSourceCopyAuxiliaryDataInfoAtIndex(src, 0, kCGImageAuxiliaryDataTypeISOGainMap) != nil) {
            return (heif10, "heic", "heic", UTType.heic.identifier, true)
          }
        }
        if let heif = ciContext.heifRepresentation(of: image, format: .RGBA8, colorSpace: colorSpace, options: opts),
           !heif.isEmpty {
          return (heif, "heic", "heic", UTType.heic.identifier, true)
        }
        // Fallback without gain map if encoder declines auxiliary channel
        let plainOpts: [CIImageRepresentationOption: Any] = [
          CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): clampedQ
        ]
        if let heif = ciContext.heifRepresentation(of: image, format: .RGBA8, colorSpace: colorSpace, options: plainOpts),
           !heif.isEmpty {
          return (heif, "heic", "heic", UTType.heic.identifier, false)
        }
      } else {
        if let heif10 = try? ciContext.heif10Representation(of: image, colorSpace: colorSpace, options: opts),
           !heif10.isEmpty {
          return (heif10, "heic", "heic", UTType.heic.identifier, false)
        }
        if let heif8 = ciContext.heifRepresentation(of: image, format: .RGBA8, colorSpace: colorSpace, options: opts),
           !heif8.isEmpty {
          return (heif8, "heic", "heic", UTType.heic.identifier, false)
        }
      }
    }

    // JPEG primary (or HEIC fallback) — natively embeds Apple MPF HDR Gain Map on iOS 17+!
    if let jpeg = ciContext.jpegRepresentation(of: image, colorSpace: colorSpace, options: opts),
       !jpeg.isEmpty {
      return (jpeg, "jpeg", "jpg", UTType.jpeg.identifier, attachedGainMap)
    }
    if attachedGainMap {
      let plainOpts: [CIImageRepresentationOption: Any] = [
        CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): clampedQ
      ]
      if let jpeg = ciContext.jpegRepresentation(of: image, colorSpace: colorSpace, options: plainOpts),
         !jpeg.isEmpty {
        return (jpeg, "jpeg", "jpg", UTType.jpeg.identifier, false)
      }
    }
    return nil
  }

  private static func buildPreservedMetadata(
    sourceMetadata: [String: Any]?,
    stockName: String?,
    width: Int,
    height: Int,
    preserveHdrMetadata: Bool = true,
    livePhotoAssetIdentifier: String? = nil
  ) -> [String: Any] {
    var result: [String: Any] = [:]
    if let src = sourceMetadata {
      if var exif = src[kCGImagePropertyExifDictionary as String] as? [String: Any] {
        exif[kCGImagePropertyExifPixelXDimension as String] = width
        exif[kCGImagePropertyExifPixelYDimension as String] = height
        result[kCGImagePropertyExifDictionary as String] = exif
      } else if let exif = src[kCGImagePropertyExifDictionary as String] {
        result[kCGImagePropertyExifDictionary as String] = exif
      }
      if let gps = src[kCGImagePropertyGPSDictionary as String] {
        result[kCGImagePropertyGPSDictionary as String] = gps
      }
      if let tiff = src[kCGImagePropertyTIFFDictionary as String] as? [String: Any] {
        result[kCGImagePropertyTIFFDictionary as String] = tiff
      }
      if var makerApple = src[kCGImagePropertyMakerAppleDictionary as String] as? [String: Any] {
        if !preserveHdrMetadata {
          // Strip Apple HDR Gain Map headroom/ratio tags ("33", "48") so Photos renders graded SDR prints accurately.
          makerApple.removeValue(forKey: "33")
          makerApple.removeValue(forKey: "48")
        }
        if let assetId = livePhotoAssetIdentifier, !assetId.isEmpty {
          makerApple["17"] = assetId
        }
        if !makerApple.isEmpty {
          result[kCGImagePropertyMakerAppleDictionary as String] = makerApple
        }
      } else if preserveHdrMetadata, let makerApple = src[kCGImagePropertyMakerAppleDictionary as String] {
        if var dict = makerApple as? [String: Any], let assetId = livePhotoAssetIdentifier, !assetId.isEmpty {
          dict["17"] = assetId
          result[kCGImagePropertyMakerAppleDictionary as String] = dict
        } else {
          result[kCGImagePropertyMakerAppleDictionary as String] = makerApple
        }
      } else if let assetId = livePhotoAssetIdentifier, !assetId.isEmpty {
        result[kCGImagePropertyMakerAppleDictionary as String] = ["17": assetId]
      }
      if let iptc = src[kCGImagePropertyIPTCDictionary as String] {
        result[kCGImagePropertyIPTCDictionary as String] = iptc
      }
    } else if let assetId = livePhotoAssetIdentifier, !assetId.isEmpty {
      result[kCGImagePropertyMakerAppleDictionary as String] = ["17": assetId]
    }
    var tiff = (result[kCGImagePropertyTIFFDictionary as String] as? [String: Any]) ?? [:]
    let cleanStock = stockName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    tiff[kCGImagePropertyTIFFSoftware as String] = cleanStock.isEmpty ? "Trouvaille" : "Trouvaille — \(cleanStock)"
    tiff[kCGImagePropertyTIFFOrientation as String] = 1
    result[kCGImagePropertyTIFFDictionary as String] = tiff
    result[kCGImagePropertyOrientation as String] = 1
    result[kCGImagePropertyPixelWidth as String] = width
    result[kCGImagePropertyPixelHeight as String] = height
    return result
  }

  private static func extractExifSummary(from metadata: [String: Any], fallbackFocal35: Double?) -> [String: Any] {
    var out: [String: Any] = [:]
    if let exif = metadata[kCGImagePropertyExifDictionary as String] as? [String: Any] {
      if let f35 = exif[kCGImagePropertyExifFocalLenIn35mmFilm as String] as? NSNumber {
        out["focalLength35mm"] = f35.doubleValue
      } else if let fallbackFocal35 {
        out["focalLength35mm"] = fallbackFocal35
      }
      if let isos = exif[kCGImagePropertyExifISOSpeedRatings as String] as? [NSNumber], let first = isos.first {
        out["iso"] = first.doubleValue
      }
      if let exp = exif[kCGImagePropertyExifExposureTime as String] as? NSNumber {
        out["exposureDurationSec"] = exp.doubleValue
      }
      if let fNum = exif[kCGImagePropertyExifFNumber as String] as? NSNumber {
        out["fNumber"] = fNum.doubleValue
      }
      if let lens = exif[kCGImagePropertyExifLensModel as String] as? String {
        out["lensModel"] = lens
      }
    } else if let fallbackFocal35 {
      out["focalLength35mm"] = fallbackFocal35
    }
    return out
  }

  // MARK: - Vision Person Segmentation

  @objc func segmentImage(_ call: CAPPluginCall) {
    let rawInput = call.getString("base64Jpeg") ?? ""
    if rawInput.isEmpty {
      call.resolve(["faceCount": 0])
      return
    }
    visionQueue.async { [weak self] in
      guard let self else {
        call.resolve(["faceCount": 0])
        return
      }
      let base64Payload: String
      if let commaIdx = rawInput.firstIndex(of: ",") {
        base64Payload = String(rawInput[rawInput.index(after: commaIdx)...])
      } else {
        base64Payload = rawInput
      }
      guard let data = Data(base64Encoded: base64Payload, options: .ignoreUnknownCharacters),
            let img = CIImage(data: data, options: [.applyOrientationProperty: true]) else {
        call.resolve(["faceCount": 0])
        return
      }
      let normalized = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
      let outW = max(64, Int(round(normalized.extent.width)))
      let outH = max(64, Int(round(normalized.extent.height)))
      if let seg = self.generateSubjectMask(for: normalized, outputWidth: outW, outputHeight: outH) {
        call.resolve([
          "maskBase64": "data:image/jpeg;base64,\(seg.jpeg.base64EncodedString())",
          "faceCount": seg.faceCount,
        ])
      } else {
        call.resolve(["faceCount": 0])
      }
    }
  }

  private func generateSubjectMask(for img: CIImage, outputWidth: Int, outputHeight: Int) -> (jpeg: Data, faceCount: Int)? {
    do {
      let srcW = img.extent.width
      let srcH = img.extent.height
      guard srcW > 16, srcH > 16 else { return nil }
      let maxDim = max(srcW, srcH)
      let segInput: CIImage
      if maxDim > 768 {
        let s = 768.0 / maxDim
        let scaled = img.transformed(by: CGAffineTransform(scaleX: s, y: s))
        segInput = scaled.transformed(by: CGAffineTransform(translationX: -scaled.extent.minX, y: -scaled.extent.minY))
      } else {
        segInput = img
      }

      let segReq = VNGeneratePersonSegmentationRequest()
      segReq.qualityLevel = .balanced
      segReq.outputPixelFormat = kCVPixelFormatType_OneComponent8
      let faceReq = VNDetectFaceRectanglesRequest()
      let handler = VNImageRequestHandler(ciImage: segInput, options: [:])
      try handler.perform([segReq, faceReq])

      let faceCount = faceReq.results?.count ?? 0
      guard let maskBuffer = segReq.results?.first?.pixelBuffer else { return nil }
      var maskCI = CIImage(cvPixelBuffer: maskBuffer)

      var avgCoverage: Double = 0
      if let avgFilter = CIFilter(name: "CIAreaAverage") {
        avgFilter.setValue(maskCI, forKey: kCIInputImageKey)
        avgFilter.setValue(CIVector(cgRect: maskCI.extent), forKey: kCIInputExtentKey)
        if let avgImg = avgFilter.outputImage {
          var pixel = [UInt8](repeating: 0, count: 4)
          let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
          ciContext.render(
            avgImg,
            toBitmap: &pixel,
            rowBytes: 4,
            bounds: CGRect(x: 0, y: 0, width: 1, height: 1),
            format: .RGBA8,
            colorSpace: colorSpace
          )
          avgCoverage = Double(pixel[0]) / 255.0
        }
      }
      if avgCoverage < 0.01 && faceCount == 0 {
        return nil
      }

      let targetW = CGFloat(max(32, outputWidth / 4))
      let targetH = CGFloat(max(32, outputHeight / 4))
      let sx = targetW / max(1.0, maskCI.extent.width)
      let sy = targetH / max(1.0, maskCI.extent.height)
      maskCI = maskCI.transformed(by: CGAffineTransform(scaleX: sx, y: sy))
      maskCI = maskCI.transformed(by: CGAffineTransform(translationX: -maskCI.extent.minX, y: -maskCI.extent.minY))

      let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
      guard let jpeg = ciContext.jpegRepresentation(
        of: maskCI,
        colorSpace: colorSpace,
        options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.85]
      ) else {
        return nil
      }
      return (jpeg, faceCount)
    } catch {
      return nil
    }
  }

  // MARK: - Retina Front Flash Overlay

  private func presentRetinaFlashOverlay(color: UIColor, completion: @escaping (Bool) -> Void) {
    let window = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
      .first { $0.isKeyWindow }
    guard let window else {
      completion(false)
      return
    }
    if let screen = window.windowScene?.screen {
      previousBrightness = screen.brightness
      flashScreen = screen
      screen.brightness = 1.0
    }
    let overlay = UIView(frame: window.bounds)
    overlay.backgroundColor = color
    overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    window.addSubview(overlay)
    CATransaction.flush()
    screenFlashView = overlay
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.06) {
      completion(overlay.window != nil)
    }
  }

  private func dismissRetinaFlashOverlay() {
    screenFlashView?.removeFromSuperview()
    screenFlashView = nil
    if let prev = previousBrightness {
      flashScreen?.brightness = prev
      previousBrightness = nil
    }
    flashScreen = nil
  }

  // MARK: - Save Image to Photos (HEIC / JPEG / PNG + Display P3 + Preserved EXIF/TIFF/GPS)

  @objc func saveImageToLibrary(_ call: CAPPluginCall) {
    guard let raw = call.getString("base64Jpeg"), !raw.isEmpty else {
      call.reject("Missing base64Jpeg", "INVALID_IMAGE")
      return
    }
    let requestedFormat = (call.getString("format") ?? "jpeg").lowercased()
    let quality = CGFloat(min(1.0, max(0.5, call.getDouble("quality") ?? 0.96)))
    let stockName = call.getString("stockName")
    let sourceFileUri = call.getString("sourceFileUri")

    processingQueue.async { [weak self] in
      guard let self else {
        call.reject("SAVE_FAILED")
        return
      }
      let payload: String
      if let comma = raw.firstIndex(of: ",") {
        payload = String(raw[raw.index(after: comma)...])
      } else {
        payload = raw
      }
      guard let inputData = Data(base64Encoded: payload, options: .ignoreUnknownCharacters), !inputData.isEmpty else {
        call.reject("Could not decode image data", "INVALID_IMAGE")
        return
      }

      // Extract original EXIF/TIFF/GPS metadata from sourceFileUri (or embedded inputData if present).
      var sourceProps: [String: Any]?
      if let sourceFileUri,
         let srcURL = trouvailleResolveLocalFileURL(sourceFileUri),
         let src = CGImageSourceCreateWithURL(srcURL as CFURL, nil),
         let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [String: Any] {
        sourceProps = props
      } else if let src = CGImageSourceCreateWithData(inputData as CFData, nil),
                let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [String: Any] {
        sourceProps = props
      }

      var outputData = inputData
      var utiIdentifier = UTType.jpeg.identifier
      var resolvedFormat = "jpeg"

      if let ciImg = CIImage(data: inputData, options: [.applyOrientationProperty: true]) {
        let normalized = ciImg.transformed(by: CGAffineTransform(translationX: -ciImg.extent.minX, y: -ciImg.extent.minY))
        let outW = Int(round(normalized.extent.width))
        let outH = Int(round(normalized.extent.height))
        let mergedMeta = Self.buildPreservedMetadata(
          sourceMetadata: sourceProps,
          stockName: stockName,
          width: outW,
          height: outH,
          preserveHdrMetadata: false
        )
        let tagged = normalized.settingProperties(mergedMeta)
        let p3Space = CGColorSpace(name: CGColorSpace.displayP3)
          ?? CGColorSpace(name: CGColorSpace.sRGB)
          ?? CGColorSpaceCreateDeviceRGB()

        if requestedFormat == "png" {
          if let pngData = self.ciContext.pngRepresentation(of: tagged, format: .RGBA8, colorSpace: p3Space, options: [:]) {
            outputData = pngData
            utiIdentifier = UTType.png.identifier
            resolvedFormat = "png"
          }
        } else if requestedFormat == "heic" {
          let heicQ = Self.effectiveEncodingQuality(format: "heic", requested: quality)
          let opts: [CIImageRepresentationOption: Any] = [
            CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): heicQ
          ]
          if let heif10 = try? self.ciContext.heif10Representation(of: tagged, colorSpace: p3Space, options: opts),
             !heif10.isEmpty {
            outputData = heif10
            utiIdentifier = UTType.heic.identifier
            resolvedFormat = "heic"
          } else if let heif8 = self.ciContext.heifRepresentation(of: tagged, format: .RGBA8, colorSpace: p3Space, options: opts),
                    !heif8.isEmpty {
            outputData = heif8
            utiIdentifier = UTType.heic.identifier
            resolvedFormat = "heic"
          } else if let jpeg = self.ciContext.jpegRepresentation(of: tagged, colorSpace: p3Space, options: opts) {
            outputData = jpeg
            utiIdentifier = UTType.jpeg.identifier
            resolvedFormat = "jpeg"
          }
        } else {
          let opts: [CIImageRepresentationOption: Any] = [
            CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): quality
          ]
          if let jpeg = self.ciContext.jpegRepresentation(of: tagged, colorSpace: p3Space, options: opts) {
            outputData = jpeg
            utiIdentifier = UTType.jpeg.identifier
            resolvedFormat = "jpeg"
          }
        }
      }

      let finalData = outputData
      let finalUti = utiIdentifier
      let finalFmt = resolvedFormat

      let performSave = {
        PHPhotoLibrary.shared().performChanges({
          let request = PHAssetCreationRequest.forAsset()
          let options = PHAssetResourceCreationOptions()
          options.uniformTypeIdentifier = finalUti
          request.addResource(with: .photo, data: finalData, options: options)
        }) { success, error in
          if success {
            call.resolve(["saved": true, "format": finalFmt])
          } else {
            call.reject(error?.localizedDescription ?? "Failed to save image to Photos", "SAVE_FAILED")
          }
        }
      }

      let handleStatus: (PHAuthorizationStatus) -> Void = { status in
        switch status {
        case .authorized, .limited:
          performSave()
        default:
          call.reject("Photos library add permission was denied", "PERMISSION_DENIED")
        }
      }

      if #available(iOS 14, *) {
        let current = PHPhotoLibrary.authorizationStatus(for: .addOnly)
        if current == .notDetermined {
          PHPhotoLibrary.requestAuthorization(for: .addOnly, handler: handleStatus)
        } else {
          handleStatus(current)
        }
      } else {
        let current = PHPhotoLibrary.authorizationStatus()
        if current == .notDetermined {
          PHPhotoLibrary.requestAuthorization(handleStatus)
        } else {
          handleStatus(current)
        }
      }
    }
  }

  @objc func saveRawToLibrary(_ call: CAPPluginCall) {
    guard let rawUri = call.getString("rawFileUri"), !rawUri.isEmpty else {
      call.reject("Missing rawFileUri", "RAW_NOT_FOUND")
      return
    }
    processingQueue.async {
      guard let rawURL = trouvailleResolveLocalFileURL(rawUri),
            FileManager.default.fileExists(atPath: rawURL.path) else {
        call.reject("RAW DNG file not found", "RAW_NOT_FOUND")
        return
      }
      Self.requestPhotosAddAuthorization { granted in
        guard granted else {
          call.reject("Photos library add permission was denied", "PERMISSION_DENIED")
          return
        }
        PHPhotoLibrary.shared().performChanges({
          let req = PHAssetCreationRequest.forAsset()
          req.addResource(with: .photo, fileURL: rawURL, options: nil)
        }) { success, error in
          if success {
            call.resolve(["saved": true])
          } else {
            call.reject(error?.localizedDescription ?? "Failed to save RAW DNG to Photos", "SAVE_FAILED")
          }
        }
      }
    }
  }

  private static func decodeRawWithDevelop(
    rawURL: URL,
    exposure: Double,
    highlights: Double,
    shadows: Double,
    noise: Double,
    captureCrop: CGRect?,
    captureRotation: Double,
    captureMirror: Bool
  ) -> CIImage? {
    let filterOpt: CIRAWFilter?
    if let f = CIRAWFilter(imageURL: rawURL) {
      filterOpt = f
    } else if let data = try? Data(contentsOf: rawURL) {
      filterOpt = CIRAWFilter(imageData: data, identifierHint: "com.adobe.raw-image")
    } else {
      filterOpt = nil
    }
    guard let rawFilter = filterOpt else { return nil }
    rawFilter.boostAmount = 0.25
    rawFilter.sharpnessAmount = 0.15
    rawFilter.luminanceNoiseReductionAmount = 0.12
    rawFilter.colorNoiseReductionAmount = 0.55
    rawFilter.isLensCorrectionEnabled = true
    rawFilter.extendedDynamicRangeAmount = 0.0
    if rawFilter.isLocalToneMapSupported {
      rawFilter.localToneMapAmount = 0.25
    }

    rawFilter.exposure = Float(max(-2.0, min(2.0, exposure)))
    let h = Float(max(0.0, min(100.0, highlights)) / 100.0)
    if rawFilter.isLocalToneMapSupported {
      rawFilter.localToneMapAmount = 0.25 + 0.65 * h
    }
    rawFilter.boostAmount = 0.25 * (1.0 - 0.6 * h)

    let s = Float(max(0.0, min(100.0, shadows)) / 100.0)
    let defaultShadow = rawFilter.boostShadowAmount
    rawFilter.boostShadowAmount = defaultShadow * (1.0 + s)

    let n = Float(max(0.0, min(100.0, noise)) / 100.0)
    rawFilter.luminanceNoiseReductionAmount = 0.12 + 0.6 * n
    rawFilter.colorNoiseReductionAmount = min(1.0, 0.55 + 0.4 * n)

    guard let rawOut = rawFilter.outputImage else { return nil }
    return Self.applyCaptureGeometry(
      to: rawOut,
      crop: captureCrop,
      rotationDeg: Int(round(captureRotation)),
      mirror: captureMirror
    )
  }

  @objc func renderRawDevelop(_ call: CAPPluginCall) {
    guard let rawUri = call.getString("rawFileUri"), !rawUri.isEmpty else {
      call.reject("Missing rawFileUri", "RAW_NOT_FOUND")
      return
    }
    let exposure = call.getDouble("exposure") ?? 0.0
    let highlights = call.getDouble("highlights") ?? 0.0
    let shadows = call.getDouble("shadows") ?? 0.0
    let noise = call.getDouble("noise") ?? 0.0
    let captureRotation = call.getDouble("captureRotation") ?? 0.0
    let captureMirror = call.getBool("captureMirror") ?? false
    let maxEdge = max(256, min(8192, call.getInt("maxEdge") ?? 1440))
    let rawOutputName = call.getString("outputName") ?? UUID().uuidString.lowercased()
    var captureCrop: CGRect?
    if let cropObj = call.getObject("captureCrop") {
      let cx = trouvailleJsDouble(cropObj, "x", default: 0.0)
      let cy = trouvailleJsDouble(cropObj, "y", default: 0.0)
      let cw = trouvailleJsDouble(cropObj, "width", default: 0.0)
      let ch = trouvailleJsDouble(cropObj, "height", default: 0.0)
      if cw > 0.001, ch > 0.001 {
        captureCrop = CGRect(x: cx, y: cy, width: cw, height: ch)
      }
    }

    processingQueue.async { [weak self] in
      guard let self else {
        call.reject("RAW_DEVELOP_FAILED")
        return
      }
      guard let rawURL = trouvailleResolveLocalFileURL(rawUri),
            FileManager.default.fileExists(atPath: rawURL.path) else {
        call.reject("RAW DNG file not found", "RAW_NOT_FOUND")
        return
      }
      guard var developed = Self.decodeRawWithDevelop(
        rawURL: rawURL,
        exposure: exposure,
        highlights: highlights,
        shadows: shadows,
        noise: noise,
        captureCrop: captureCrop,
        captureRotation: captureRotation,
        captureMirror: captureMirror
      ) else {
        call.reject("Could not decode RAW DNG", "RAW_DECODE_FAILED")
        return
      }
      let longest = max(developed.extent.width, developed.extent.height)
      if longest > CGFloat(maxEdge) {
        developed = Self.scaleImageLanczos(developed, scale: CGFloat(maxEdge) / longest)
      }
      let outW = Int(round(developed.extent.width))
      let outH = Int(round(developed.extent.height))
      let p3Space = CGColorSpace(name: CGColorSpace.displayP3)
        ?? CGColorSpace(name: CGColorSpace.sRGB)
        ?? CGColorSpaceCreateDeviceRGB()
      guard let jpeg = self.ciContext.jpegRepresentation(
        of: developed,
        colorSpace: p3Space,
        options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.88]
      ) else {
        call.reject("Could not encode RAW develop preview", "RAW_ENCODE_FAILED")
        return
      }
      do {
        let dir = try trouvailleDocumentsSubdir("photos")
        let safeName = Self.sanitizedFileId(rawOutputName)
        let fileName = "\(safeName)-rawdev.jpg"
        let outURL = dir.appendingPathComponent(fileName)
        try jpeg.write(to: outURL, options: .atomic)
        let ts = Int(Date().timeIntervalSince1970 * 1000)
        call.resolve([
          "webPath": "trouvaille-cam://media/photos/\(fileName)?v=\(ts)",
          "width": outW,
          "height": outH,
        ])
      } catch {
        call.reject(error.localizedDescription, "RAW_WRITE_FAILED")
      }
    }
  }

  private func generateForegroundSubjectBokehMask(for image: CIImage) -> CIImage? {
    let norm = image.transformed(by: CGAffineTransform(translationX: -image.extent.minX, y: -image.extent.minY))
    let srcW = norm.extent.width
    let srcH = norm.extent.height
    guard srcW > 16, srcH > 16 else { return nil }
    let maxDim = max(srcW, srcH)
    let segInput: CIImage
    if maxDim > 1024 {
      let s = 1024.0 / maxDim
      let scaled = norm.transformed(by: CGAffineTransform(scaleX: s, y: s))
      segInput = scaled.transformed(by: CGAffineTransform(translationX: -scaled.extent.minX, y: -scaled.extent.minY))
    } else {
      segInput = norm
    }

    if #available(iOS 17.0, *) {
      do {
        let req = VNGenerateForegroundInstanceMaskRequest()
        let handler = VNImageRequestHandler(ciImage: segInput, options: [:])
        try handler.perform([req])
        if let obs = req.results?.first, !obs.allInstances.isEmpty {
          let pb = try obs.generateScaledMaskForImage(forInstances: obs.allInstances, from: handler)
          let ci = CIImage(cvPixelBuffer: pb)
          return ci.transformed(by: CGAffineTransform(translationX: -ci.extent.minX, y: -ci.extent.minY))
        }
      } catch {
        // Fall through to person segmentation fallback.
      }
    }

    do {
      let segReq = VNGeneratePersonSegmentationRequest()
      segReq.qualityLevel = .balanced
      segReq.outputPixelFormat = kCVPixelFormatType_OneComponent8
      let handler = VNImageRequestHandler(ciImage: segInput, options: [:])
      try handler.perform([segReq])
      guard let pb = segReq.results?.first?.pixelBuffer else { return nil }
      let maskCI = CIImage(cvPixelBuffer: pb)
      return maskCI.transformed(by: CGAffineTransform(translationX: -maskCI.extent.minX, y: -maskCI.extent.minY))
    } catch {
      return nil
    }
  }

  private func resolveOrGenerateSubjectMaskCI(
    sourceURL: URL,
    baseDecoded: CIImage,
    maskFileUri: String?,
    cacheKey: String?
  ) -> CIImage? {
    let resolvedKey = (cacheKey?.isEmpty == false) ? cacheKey! : sourceURL.deletingPathExtension().lastPathComponent
    let safeKey = Self.sanitizedFileId(resolvedKey)
    if let dir = try? trouvailleDocumentsSubdir("photos") {
      let cachedURL = dir.appendingPathComponent("\(safeKey)-subjdepth.png")
      if FileManager.default.fileExists(atPath: cachedURL.path),
         let cached = CIImage(contentsOf: cachedURL, options: [.applyOrientationProperty: true]) {
        return cached
      }
    }

    if let generated = generateForegroundSubjectBokehMask(for: baseDecoded) {
      if let dir = try? trouvailleDocumentsSubdir("photos") {
        let cachedURL = dir.appendingPathComponent("\(safeKey)-subjdepth.png")
        let srgbSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
        if let png = ciContext.pngRepresentation(of: generated, format: .RGBA8, colorSpace: srgbSpace, options: [:]) {
          try? png.write(to: cachedURL, options: .atomic)
        }
      }
      return generated
    }

    if let uri = maskFileUri,
       !uri.isEmpty,
       let mURL = trouvailleResolveLocalFileURL(uri),
       FileManager.default.fileExists(atPath: mURL.path),
       let existingMask = CIImage(contentsOf: mURL, options: [.applyOrientationProperty: true]) {
      return existingMask
    }
    return nil
  }

  @objc func renderDepthPreview(_ call: CAPPluginCall) {
    guard let sourceUri = call.getString("sourceFileUri"), !sourceUri.isEmpty else {
      call.reject("Missing sourceFileUri", "DEPTH_NOT_FOUND")
      return
    }
    let depthUri = call.getString("depthFileUri")
    let maskFileUri = call.getString("maskFileUri")
    let aperture = Float(max(1.4, min(16.0, call.getDouble("aperture") ?? 2.8)))
    let focusX = Float(max(0.0, min(1.0, call.getDouble("focusX") ?? 0.5)))
    let focusY = Float(max(0.0, min(1.0, call.getDouble("focusY") ?? 0.5)))
    let maxEdge = max(256, min(2048, call.getInt("maxEdge") ?? 1440))
    let rawOutputName = call.getString("outputName") ?? UUID().uuidString.lowercased()
    let rawFileUri = call.getString("rawFileUri")
    let rawObj = call.getObject("raw")
    var rawCaptureCrop: CGRect?
    if let rawCropObj = call.getObject("captureCrop") {
      let cx = trouvailleJsDouble(rawCropObj, "x", default: 0.0)
      let cy = trouvailleJsDouble(rawCropObj, "y", default: 0.0)
      let cw = trouvailleJsDouble(rawCropObj, "width", default: 0.0)
      let ch = trouvailleJsDouble(rawCropObj, "height", default: 0.0)
      if cw > 0.001, ch > 0.001 {
        rawCaptureCrop = CGRect(x: cx, y: cy, width: cw, height: ch)
      }
    }
    let rawCaptureRotation = call.getDouble("captureRotation") ?? 0.0
    let rawCaptureMirror = call.getBool("captureMirror") ?? false
    let rawExp = rawObj.map { trouvailleJsDouble($0, "exposure", default: 0.0) } ?? 0.0
    let rawHi = rawObj.map { trouvailleJsDouble($0, "highlights", default: 0.0) } ?? 0.0
    let rawSh = rawObj.map { trouvailleJsDouble($0, "shadows", default: 0.0) } ?? 0.0
    let rawNoise = rawObj.map { trouvailleJsDouble($0, "noise", default: 0.0) } ?? 0.0
    let hasNonNeutralRaw = rawObj != nil && (abs(rawExp) > 0.001 || rawHi > 0.5 || rawSh > 0.5 || rawNoise > 0.5)

    processingQueue.async { [weak self] in
      guard let self else {
        call.reject("DEPTH_PREVIEW_FAILED")
        return
      }
      guard let sourceURL = trouvailleResolveLocalFileURL(sourceUri),
            FileManager.default.fileExists(atPath: sourceURL.path),
            let dev = self.metalDevice,
            let queue = self.metalQueue,
            let metalCI = self.metalCIContext,
            let stillV3 = self.stillV3Pipeline else {
        call.reject("Optical depth pipeline or source file unavailable", "DEPTH_NOT_FOUND")
        return
      }

      var decodeOpts: [CIImageOption: Any] = [.applyOrientationProperty: true]
      if #available(iOS 17.0, *) {
        decodeOpts[.expandToHDR] = false
      }
      let baseDecoded: CIImage
      if hasNonNeutralRaw,
         let rUri = rawFileUri,
         !rUri.isEmpty,
         let rURL = trouvailleResolveLocalFileURL(rUri),
         FileManager.default.fileExists(atPath: rURL.path),
         let rawImg = Self.decodeRawWithDevelop(
           rawURL: rURL,
           exposure: rawExp,
           highlights: rawHi,
           shadows: rawSh,
           noise: rawNoise,
           captureCrop: rawCaptureCrop,
           captureRotation: rawCaptureRotation,
           captureMirror: rawCaptureMirror
         ) {
        baseDecoded = rawImg
      } else if let masterImg = CIImage(contentsOf: sourceURL, options: decodeOpts) {
        baseDecoded = masterImg
      } else {
        call.reject("Could not decode source photo for depth preview", "DEPTH_DECODE_FAILED")
        return
      }

      let rawDepth: CIImage
      let subjectMode: Bool
      if let dUri = depthUri,
         !dUri.isEmpty,
         let depthURL = trouvailleResolveLocalFileURL(dUri),
         FileManager.default.fileExists(atPath: depthURL.path),
         let hwDepth = CIImage(contentsOf: depthURL, options: [.applyOrientationProperty: true]) {
        rawDepth = hwDepth
        subjectMode = false
      } else if let subjectMask = self.resolveOrGenerateSubjectMaskCI(
        sourceURL: sourceURL,
        baseDecoded: baseDecoded,
        maskFileUri: maskFileUri,
        cacheKey: rawOutputName
      ) {
        rawDepth = subjectMask
        subjectMode = true
      } else {
        call.reject("No depth map or foreground subject detected for bokeh", "NO_SUBJECT_FOR_DEPTH")
        return
      }

      var baseImg = baseDecoded.transformed(by: CGAffineTransform(translationX: -baseDecoded.extent.minX, y: -baseDecoded.extent.minY))
      let longest = max(baseImg.extent.width, baseImg.extent.height)
      if longest > CGFloat(maxEdge) {
        baseImg = Self.scaleImageLanczos(baseImg, scale: CGFloat(maxEdge) / longest)
      }
      let outW = Int(round(baseImg.extent.width))
      let outH = Int(round(baseImg.extent.height))
      guard outW >= 16, outH >= 16 else {
        call.reject("Invalid preview dimensions", "DEPTH_PREVIEW_FAILED")
        return
      }

      let dNorm = rawDepth.transformed(by: CGAffineTransform(translationX: -rawDepth.extent.minX, y: -rawDepth.extent.minY))
      let dW = max(16, outW / 2)
      let dH = max(16, outH / 2)
      let scaledDepth = dNorm.transformed(by: CGAffineTransform(
        scaleX: CGFloat(dW) / max(1.0, dNorm.extent.width),
        y: CGFloat(dH) / max(1.0, dNorm.extent.height)
      ))

      let srcDesc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba16Float, width: outW, height: outH, mipmapped: false)
      srcDesc.storageMode = .private
      srcDesc.usage = [.shaderRead, .shaderWrite, .renderTarget]
      let dDesc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: dW, height: dH, mipmapped: false)
      dDesc.storageMode = .private
      dDesc.usage = [.shaderRead, .shaderWrite, .renderTarget]

      guard let srcTex = dev.makeTexture(descriptor: srcDesc),
            let dstTex = dev.makeTexture(descriptor: srcDesc),
            let depthTex = dev.makeTexture(descriptor: dDesc),
            let cb = queue.makeCommandBuffer() else {
        call.reject("Could not allocate Metal depth preview textures", "DEPTH_PREVIEW_FAILED")
        return
      }

      let p3Space = CGColorSpace(name: CGColorSpace.displayP3)
        ?? CGColorSpace(name: CGColorSpace.sRGB)
        ?? CGColorSpaceCreateDeviceRGB()
      let linearSpace = CGColorSpace(name: CGColorSpace.linearSRGB) ?? CGColorSpaceCreateDeviceRGB()
      let bounds = CGRect(x: 0, y: 0, width: outW, height: outH)
      let dBounds = CGRect(x: 0, y: 0, width: dW, height: dH)

      metalCI.render(baseImg, to: srcTex, commandBuffer: cb, bounds: bounds, colorSpace: p3Space)
      metalCI.render(scaledDepth, to: depthTex, commandBuffer: cb, bounds: dBounds, colorSpace: linearSpace)
      let ok = stillV3.encodeOpticalBokeh(
        source: srcTex,
        destination: dstTex,
        depth: depthTex,
        focusX: focusX,
        focusY: focusY,
        aperture: aperture,
        subjectMode: subjectMode,
        commandBuffer: cb
      )
      cb.commit()
      cb.waitUntilCompleted()

      guard ok, cb.error == nil,
            let outCI = CIImage(mtlTexture: dstTex, options: [.colorSpace: p3Space]) else {
        call.reject("Optical depth Metal render failed", "DEPTH_PREVIEW_FAILED")
        return
      }
      let jpeg = withExtendedLifetime(dstTex) {
        self.ciContext.jpegRepresentation(
          of: outCI.cropped(to: bounds),
          colorSpace: p3Space,
          options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.88]
        )
      }
      guard let jpeg else {
        call.reject("Could not encode optical depth preview", "DEPTH_ENCODE_FAILED")
        return
      }
      do {
        let dir = try trouvailleDocumentsSubdir("photos")
        let safeName = Self.sanitizedFileId(rawOutputName)
        let fileName = "\(safeName)-depthdev.jpg"
        let outURL = dir.appendingPathComponent(fileName)
        try jpeg.write(to: outURL, options: .atomic)
        self.ciContext.clearCaches()
        let ts = Int(Date().timeIntervalSince1970 * 1000)
        call.resolve([
          "webPath": "trouvaille-cam://media/photos/\(fileName)?v=\(ts)",
          "width": outW,
          "height": outH,
          "mode": subjectMode ? "subject" : "optical",
        ])
      } catch {
        self.ciContext.clearCaches()
        call.reject(error.localizedDescription, "DEPTH_WRITE_FAILED")
      }
    }
  }

  // MARK: - Native 16-Bit Metal Still Photo Export & Bit-for-Bit Original Pass-Through

  private static func requestPhotosAddAuthorization(_ completion: @escaping (Bool) -> Void) {
    let handleStatus: (PHAuthorizationStatus) -> Void = { status in
      switch status {
      case .authorized, .limited:
        completion(true)
      default:
        completion(false)
      }
    }
    if #available(iOS 14, *) {
      let current = PHPhotoLibrary.authorizationStatus(for: .addOnly)
      if current == .notDetermined {
        PHPhotoLibrary.requestAuthorization(for: .addOnly, handler: handleStatus)
      } else {
        handleStatus(current)
      }
    } else {
      let current = PHPhotoLibrary.authorizationStatus()
      if current == .notDetermined {
        PHPhotoLibrary.requestAuthorization(handleStatus)
      } else {
        handleStatus(current)
      }
    }
  }

  private static func exportCacheDirectory() throws -> URL {
    guard let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else {
      throw NSError(domain: "Trouvaille", code: -1, userInfo: [NSLocalizedDescriptionKey: "Caches directory unavailable"])
    }
    let dir = caches.appendingPathComponent("trouvaille-exports", isDirectory: true)
    if !FileManager.default.fileExists(atPath: dir.path) {
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    return dir
  }

  /// Applies 90° rotation multiples, horizontal mirror, arbitrary straighten (with zoom-to-fill),
  /// and normalized crop identically to both full-res main image and half-res HDR gain map.
  private static func applyExportGeometry(
    to input: CIImage,
    crop: CGRect?,
    rotationDeg: Double,
    mirror: Bool
  ) -> CIImage {
    var img = input.transformed(by: CGAffineTransform(translationX: -input.extent.minX, y: -input.extent.minY))

    let quarterTurns = Int((rotationDeg / 90.0).rounded())
    let rot90 = ((quarterTurns % 4) + 4) % 4 * 90
    let straightenDeg = rotationDeg - Double(quarterTurns * 90)

    if rot90 != 0 {
      // Negative angle = clockwise in CoreImage (matches HTML Canvas positive clockwise rotation).
      img = img.transformed(by: CGAffineTransform(rotationAngle: -CGFloat(rot90) * .pi / 180.0))
      img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
    }

    if mirror {
      img = img.transformed(by: CGAffineTransform(scaleX: -1, y: 1))
      img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
    }

    if abs(straightenDeg) > 0.01 {
      let w = img.extent.width
      let h = img.extent.height
      if w > 1 && h > 1 {
        let angleRad = -CGFloat(straightenDeg) * .pi / 180.0
        let cosA = abs(cos(angleRad))
        let sinA = abs(sin(angleRad))
        let rotScale = max((w * cosA + h * sinA) / w, (h * cosA + w * sinA) / h)
        let cx = w * 0.5
        let cy = h * 0.5
        let xform = CGAffineTransform(translationX: -cx, y: -cy)
          .concatenating(CGAffineTransform(rotationAngle: angleRad))
          .concatenating(CGAffineTransform(scaleX: rotScale, y: rotScale))
          .concatenating(CGAffineTransform(translationX: cx, y: cy))
        img = img.transformed(by: xform).cropped(to: CGRect(x: 0, y: 0, width: w, height: h))
      }
    }

    if let c = crop, c.width > 0.001, c.height > 0.001 {
      let cx = max(0.0, min(1.0, c.origin.x))
      let cy = max(0.0, min(1.0, c.origin.y))
      let cw = max(0.001, min(1.0 - cx, c.size.width))
      let ch = max(0.001, min(1.0 - cy, c.size.height))
      if cx > 0.0005 || cy > 0.0005 || cw < 0.9995 || ch < 0.9995 {
        let e = img.extent
        let rect = CGRect(
          x: e.minX + cx * e.width,
          y: e.minY + (1.0 - cy - ch) * e.height,
          width: cw * e.width,
          height: ch * e.height
        ).integral.intersection(e)
        if !rect.isEmpty {
          img = img.cropped(to: rect)
          img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
        }
      }
    }
    return img
  }

  private static func attenuateGainMap(_ gainMap: CIImage?, scale: Double) -> CIImage? {
    guard let gm = gainMap else { return nil }
    let clamped = max(0.0, min(1.0, scale))
    if clamped <= 0.001 { return nil }
    if clamped >= 0.999 { return gm }
    guard let mat = CIFilter(name: "CIColorMatrix") else { return gm }
    let s = CGFloat(clamped)
    mat.setValue(gm, forKey: kCIInputImageKey)
    mat.setValue(CIVector(x: s, y: 0, z: 0, w: 0), forKey: "inputRVector")
    mat.setValue(CIVector(x: 0, y: s, z: 0, w: 0), forKey: "inputGVector")
    mat.setValue(CIVector(x: 0, y: 0, z: s, w: 0), forKey: "inputBVector")
    mat.setValue(CIVector(x: 0, y: 0, z: 0, w: 1), forKey: "inputAVector")
    mat.setValue(CIVector(x: 0, y: 0, z: 0, w: 0), forKey: "inputBiasVector")
    return mat.outputImage?.cropped(to: gm.extent) ?? gm
  }

  private static func parseDateStampPalette(color: String?, style: String?) -> (ink: UIColor, glow: UIColor, isDot: Bool) {
    let isDot = (style?.lowercased() == "dot")
    let raw = (color ?? (isDot ? "amber" : "amber")).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if raw.hasPrefix("#") {
      let hex = String(raw.dropFirst())
      if hex.count == 6, let val = UInt32(hex, radix: 16) {
        let r = CGFloat((val >> 16) & 0xFF) / 255.0
        let g = CGFloat((val >> 8) & 0xFF) / 255.0
        let b = CGFloat(val & 0xFF) / 255.0
        let ink = UIColor(red: r, green: g, blue: b, alpha: 1.0)
        let glow = UIColor(red: max(0.0, r * 0.85), green: max(0.0, g * 0.45), blue: max(0.0, b * 0.2), alpha: isDot ? 0.72 : 0.65)
        return (ink, glow, isDot)
      }
    }
    switch raw {
    case "red":
      return (
        UIColor(red: 1.0, green: 0.40, blue: 0.365, alpha: 1.0),
        UIColor(red: 0.306, green: 0.078, blue: 0.075, alpha: 0.78),
        isDot
      )
    case "ivory":
      return (
        UIColor(red: 0.945, green: 0.875, blue: 0.745, alpha: 1.0),
        UIColor(red: 0.278, green: 0.216, blue: 0.141, alpha: 0.72),
        isDot
      )
    case "white":
      return (
        UIColor.white,
        UIColor(red: 0.125, green: 0.125, blue: 0.125, alpha: 0.72),
        isDot
      )
    case "ink":
      return (
        UIColor(red: 0.129, green: 0.122, blue: 0.110, alpha: 1.0),
        UIColor(red: 0.898, green: 0.855, blue: 0.784, alpha: 0.72),
        isDot
      )
    default: // "amber"
      return (
        UIColor(red: 1.0, green: 0.702, blue: 0.361, alpha: 1.0),
        isDot
          ? UIColor(red: 1.0, green: 0.463, blue: 0.110, alpha: 0.72)
          : UIColor(red: 0.349, green: 0.161, blue: 0.035, alpha: 0.78),
        isDot
      )
    }
  }

  /// Maps ASCII/Quartz date characters to 7-segment LED bitmasks matching `QUARTZ_LED_GLSL` in v3Pipeline.ts.
  /// Returns nil for editorial/month-year/kanji characters so `compositeDateStamp` falls back cleanly to Menlo-Bold.
  private static func quartzGlyphCode(for ch: Character) -> Int? {
    switch ch {
    case "0": return 63
    case "1": return 6
    case "2": return 91
    case "3": return 79
    case "4": return 102
    case "5": return 109
    case "6": return 125
    case "7": return 7
    case "8": return 127
    case "9": return 111
    case "-": return 64
    case "'", "\u{2019}": return 128
    case ".": return 129
    case "\u{00B7}": return 130
    case "/": return 131
    case ":": return 132
    case " ": return 0
    default: return nil
    }
  }

  private static func drawQuartzGlyph(
    in cgCtx: CGContext,
    code: Int,
    originX: CGFloat,
    originY: CGFloat,
    charW: CGFloat,
    charH: CGFloat,
    isDot: Bool
  ) {
    guard code > 0 else { return }
    let pt = { (u: CGFloat, v: CGFloat) -> CGPoint in
      CGPoint(x: originX + u * charW, y: originY + v * charH)
    }
    let addSeg = { (u0: CGFloat, v0: CGFloat, u1: CGFloat, v1: CGFloat) in
      cgCtx.move(to: pt(u0, v0))
      cgCtx.addLine(to: pt(u1, v1))
    }
    let addDot = { (u: CGFloat, v: CGFloat, rNorm: CGFloat) in
      let r = charW * rNorm
      let c = pt(u, v)
      cgCtx.fillEllipse(in: CGRect(x: c.x - r, y: c.y - r, width: r * 2.0, height: r * 2.0))
    }

    if code <= 127 {
      cgCtx.beginPath()
      if (code & 1) != 0 { addSeg(0.22, 0.10, 0.78, 0.10) }
      if (code & 2) != 0 { addSeg(0.84, 0.16, 0.84, 0.45) }
      if (code & 4) != 0 { addSeg(0.84, 0.55, 0.84, 0.84) }
      if (code & 8) != 0 { addSeg(0.22, 0.90, 0.78, 0.90) }
      if (code & 16) != 0 { addSeg(0.16, 0.55, 0.16, 0.84) }
      if (code & 32) != 0 { addSeg(0.16, 0.16, 0.16, 0.45) }
      if (code & 64) != 0 { addSeg(0.22, 0.50, 0.78, 0.50) }
      cgCtx.strokePath()
    } else if code == 128 {
      cgCtx.beginPath()
      addSeg(0.56, 0.08, 0.46, 0.30)
      cgCtx.strokePath()
    } else if code == 129 {
      addDot(0.50, 0.86, isDot ? 0.115 : 0.105)
    } else if code == 130 {
      addDot(0.50, 0.50, isDot ? 0.115 : 0.105)
    } else if code == 131 {
      cgCtx.beginPath()
      addSeg(0.76, 0.12, 0.24, 0.88)
      cgCtx.strokePath()
    } else if code == 132 {
      let rNorm: CGFloat = isDot ? 0.105 : 0.095
      addDot(0.50, 0.33, rNorm)
      addDot(0.50, 0.67, rNorm)
    }
  }

  /// Renders a crisp anti-aliased Quartz LED date stamp (7-segment vector glyphs for numeric/classic stamps,
  /// Menlo-Bold fallback for editorial/month-year/kanji) and composites it at full resolution.
  private static func compositeDateStamp(
    onto baseImage: CIImage,
    text: String,
    color: String?,
    position: String?,
    style: String?
  ) -> CIImage {
    let cleanText = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanText.isEmpty else { return baseImage }
    let imgW = baseImage.extent.width
    let imgH = baseImage.extent.height
    guard imgW >= 64, imgH >= 64 else { return baseImage }

    let palette = parseDateStampPalette(color: color, style: style)
    let quartzCodes = cleanText.compactMap { quartzGlyphCode(for: $0) }
    let useSevenSegment = (quartzCodes.count == cleanText.count)

    let pad: CGFloat
    let rendered: UIImage
    if useSevenSegment {
      let charH = max(12.0, round(min(imgW, imgH) * (palette.isDot ? 0.029 : 0.031)))
      let charW = charH * 0.60
      let advance = charW * 1.18
      let totalW = CGFloat(quartzCodes.count) * advance - (advance - charW)
      let blurRadius = max(2.0, round(charH * (palette.isDot ? 0.36 : 0.20)))
      pad = ceil(blurRadius * 2.0 + 4.0)
      let boxW = max(2, Int(ceil(totalW + pad * 2.0)))
      let boxH = max(2, Int(ceil(charH + pad * 2.0)))

      let fmt = UIGraphicsImageRendererFormat()
      fmt.scale = 1.0
      fmt.opaque = false
      let renderer = UIGraphicsImageRenderer(size: CGSize(width: boxW, height: boxH), format: fmt)
      rendered = renderer.image { ctx in
        let cgCtx = ctx.cgContext
        cgCtx.setShouldAntialias(true)
        cgCtx.setAllowsAntialiasing(true)
        cgCtx.setLineCap(.round)
        cgCtx.setLineJoin(.round)
        cgCtx.setLineWidth(charW * (palette.isDot ? 0.19 : 0.172))
        cgCtx.setStrokeColor(palette.ink.cgColor)
        cgCtx.setFillColor(palette.ink.cgColor)
        cgCtx.setShadow(offset: .zero, blur: blurRadius, color: palette.glow.cgColor)
        for (idx, code) in quartzCodes.enumerated() {
          drawQuartzGlyph(
            in: cgCtx,
            code: code,
            originX: pad + CGFloat(idx) * advance,
            originY: pad,
            charW: charW,
            charH: charH,
            isDot: palette.isDot
          )
        }
      }
    } else {
      let fontSize = max(12.0, round(min(imgW, imgH) * (palette.isDot ? 0.026 : 0.028)))
      let font = UIFont(name: "Menlo-Bold", size: fontSize)
        ?? UIFont.monospacedDigitSystemFont(ofSize: fontSize, weight: .semibold)
      let attrs: [NSAttributedString.Key: Any] = [
        .font: font,
        .foregroundColor: palette.ink,
        .kern: fontSize * 0.06,
      ]
      let nsText = cleanText as NSString
      let textSize = nsText.size(withAttributes: attrs)
      let blurRadius = max(2.0, round(fontSize * (palette.isDot ? 0.42 : 0.22)))
      pad = ceil(blurRadius * 2.0 + 4.0)
      let boxW = max(2, Int(ceil(textSize.width + pad * 2.0)))
      let boxH = max(2, Int(ceil(textSize.height + pad * 2.0)))

      let fmt = UIGraphicsImageRendererFormat()
      fmt.scale = 1.0
      fmt.opaque = false
      let renderer = UIGraphicsImageRenderer(size: CGSize(width: boxW, height: boxH), format: fmt)
      rendered = renderer.image { ctx in
        let cgCtx = ctx.cgContext
        cgCtx.setShouldAntialias(true)
        cgCtx.setAllowsAntialiasing(true)
        cgCtx.setShadow(offset: .zero, blur: blurRadius, color: palette.glow.cgColor)
        nsText.draw(at: CGPoint(x: pad, y: pad), withAttributes: attrs)
      }
    }
    guard let stampCG = rendered.cgImage else { return baseImage }
    var stampCI = CIImage(cgImage: stampCG)
    let pos = (position ?? "bottom-right").lowercased()
    if pos == "vertical-left" {
      stampCI = stampCI.transformed(by: CGAffineTransform(rotationAngle: .pi / 2.0))
      stampCI = stampCI.transformed(by: CGAffineTransform(translationX: -stampCI.extent.minX, y: -stampCI.extent.minY))
    }

    let sw = stampCI.extent.width
    let sh = stampCI.extent.height
    let tx: CGFloat
    let ty: CGFloat
    switch pos {
    case "vertical-left":
      tx = round(imgW * 0.048) - pad
      ty = round(imgH * 0.06) - pad
    case "bottom-left":
      tx = round(imgW * 0.055) - pad
      ty = round(imgH * 0.045) - pad
    case "top-left":
      tx = round(imgW * 0.055) - pad
      ty = round(imgH * 0.955) - sh + pad
    case "top-right":
      tx = round(imgW * 0.945) - sw + pad
      ty = round(imgH * 0.955) - sh + pad
    default: // "bottom-right"
      tx = round(imgW * 0.945) - sw + pad
      ty = round(imgH * 0.045) - pad
    }

    let placed = stampCI.transformed(by: CGAffineTransform(translationX: baseImage.extent.minX + tx, y: baseImage.extent.minY + ty))
    return placed.composited(over: baseImage).cropped(to: baseImage.extent)
  }

  @objc func exportPhotoNative(_ call: CAPPluginCall) {
    guard let sourceUri = call.getString("sourceFileUri"), !sourceUri.isEmpty else {
      call.reject("Missing sourceFileUri", "INVALID_SOURCE")
      return
    }
    let saveToLibrary = call.getBool("saveToLibrary") ?? true
    let rawFormat = (call.getString("format") ?? "heic").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let requestedFormat = (rawFormat == "jpg" || rawFormat == "jpeg") ? "jpeg" : (rawFormat == "png" ? "png" : "heic")
    let quality = CGFloat(min(1.0, max(0.5, call.getDouble("quality") ?? 0.94)))
    let maxEdge = max(0, call.getInt("maxEdge") ?? Int(call.getDouble("maxEdge") ?? 0))
    let isOriginalPassThrough = call.getBool("isOriginalPassThrough") ?? false
    let rawStockName = call.getString("stockName")?.trimmingCharacters(in: .whitespacesAndNewlines)
    let stockName = (rawStockName?.isEmpty == false) ? rawStockName : nil

    var cropRect: CGRect?
    if let cropObj = call.getObject("crop") {
      let cx = trouvailleJsDouble(cropObj, "x", default: 0.0)
      let cy = trouvailleJsDouble(cropObj, "y", default: 0.0)
      let cw = trouvailleJsDouble(cropObj, "width", default: 0.0)
      let ch = trouvailleJsDouble(cropObj, "height", default: 0.0)
      if cw > 0.001, ch > 0.001 {
        cropRect = CGRect(x: cx, y: cy, width: cw, height: ch)
      }
    }
    let rotation = call.getDouble("rotation") ?? 0.0
    let mirror = call.getBool("mirror") ?? false
    let lutDimension = max(2, min(65, call.getInt("lutDimension") ?? Int(call.getDouble("lutDimension") ?? 33)))
    let lutFloat32Base64 = call.getString("lutFloat32Base64")
    let lutBase64 = call.getString("lutBase64")
    let halation = max(0.0, min(1.0, call.getDouble("halation") ?? 0.0))
    let bloom = max(0.0, min(1.0, call.getDouble("bloom") ?? 0.0))
    let grain = max(0.0, min(1.0, call.getDouble("grain") ?? 0.0))
    let vignette = max(0.0, min(1.0, call.getDouble("vignette") ?? 0.0))
    let preGrainSoften = max(0.0, min(1.0, call.getDouble("preGrainSoften") ?? 0.0))
    let organicClarity = max(0.0, min(0.45, call.getDouble("organicClarity") ?? 0.18))
    let sharpenDetail = max(0.0, min(0.5, call.getDouble("sharpenDetail") ?? 0.0))
    let grainSizeRatio = max(0.4, min(2.5, call.getDouble("grainSizeRatio") ?? 1.0))
    let smartLight = call.getBool("smartLight") ?? false
    let smartLightScale = max(0.0, min(1.0, call.getDouble("smartLightScale") ?? 0.5))
    let flashFired = call.getBool("flashFired") ?? false
    let gainMapScale = max(0.0, min(1.0, call.getDouble("gainMapScale") ?? 1.0))
    let dateStampText = (call.getString("dateStampText") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let dateStampColor = call.getString("dateStampColor")
    let dateStampPosition = call.getString("dateStampPosition")
    let dateStampStyle = call.getString("dateStampStyle")
    let finishObj = call.getObject("finish")
    let maskFileUri = call.getString("maskFileUri")
    let depthFileUri = call.getString("depthFileUri")
    let depthCacheKey = call.getString("depthCacheKey")
    let depthObj = call.getObject("depth")
    let depthAperture = depthObj.map { trouvailleJsDouble($0, "aperture", default: 16.0) } ?? 16.0
    let depthFocusX = depthObj.map { trouvailleJsDouble($0, "focusX", default: 0.5) } ?? 0.5
    let depthFocusY = depthObj.map { trouvailleJsDouble($0, "focusY", default: 0.5) } ?? 0.5
    let rawFileUri = call.getString("rawFileUri")
    let rawObj = call.getObject("raw")
    var rawCaptureCrop: CGRect?
    if let rawCropObj = call.getObject("captureCrop") {
      let cx = trouvailleJsDouble(rawCropObj, "x", default: 0.0)
      let cy = trouvailleJsDouble(rawCropObj, "y", default: 0.0)
      let cw = trouvailleJsDouble(rawCropObj, "width", default: 0.0)
      let ch = trouvailleJsDouble(rawCropObj, "height", default: 0.0)
      if cw > 0.001, ch > 0.001 {
        rawCaptureCrop = CGRect(x: cx, y: cy, width: cw, height: ch)
      }
    }
    let rawCaptureRotation = call.getDouble("captureRotation") ?? 0.0
    let rawCaptureMirror = call.getBool("captureMirror") ?? false
    let rawExp = rawObj.map { trouvailleJsDouble($0, "exposure", default: 0.0) } ?? 0.0
    let rawHi = rawObj.map { trouvailleJsDouble($0, "highlights", default: 0.0) } ?? 0.0
    let rawSh = rawObj.map { trouvailleJsDouble($0, "shadows", default: 0.0) } ?? 0.0
    let rawNoise = rawObj.map { trouvailleJsDouble($0, "noise", default: 0.0) } ?? 0.0
    let hasNonNeutralRaw = rawObj != nil && (abs(rawExp) > 0.001 || rawHi > 0.5 || rawSh > 0.5 || rawNoise > 0.5)
    let livePhotoVideoUri = call.getString("livePhotoVideoUri")
    let resolvedLiveVideoURL: URL? = {
      guard let uri = livePhotoVideoUri,
            !uri.isEmpty,
            let url = trouvailleResolveLocalFileURL(uri),
            FileManager.default.fileExists(atPath: url.path) else { return nil }
      return url
    }()

    processingQueue.async { [weak self] in
      guard let self else {
        call.reject("EXPORT_FAILED")
        return
      }
      guard let masterURL = trouvailleResolveLocalFileURL(sourceUri),
            FileManager.default.fileExists(atPath: masterURL.path) else {
        call.reject("Source master photo file not found", "SOURCE_NOT_FOUND")
        return
      }
      let resolvedRawURL: URL? = {
        guard hasNonNeutralRaw,
              let uri = rawFileUri,
              !uri.isEmpty,
              let url = trouvailleResolveLocalFileURL(uri),
              FileManager.default.fileExists(atPath: url.path) else { return nil }
        return url
      }()

      let wantsDepthBokeh = (depthAperture < 15.8)
      let resolvedDepthURL: URL? = {
        guard wantsDepthBokeh,
              let uri = depthFileUri,
              !uri.isEmpty,
              let url = trouvailleResolveLocalFileURL(uri),
              FileManager.default.fileExists(atPath: url.path) else { return nil }
        return url
      }()

      let srcInfo: (width: Int, height: Int, format: String, ext: String, properties: [String: Any]?, hasGainMap: Bool)
      if let imgSrc = CGImageSourceCreateWithURL(masterURL as CFURL, nil) {
        srcInfo = Self.inspectImageSource(imgSrc)
      } else {
        srcInfo = (0, 0, "heic", masterURL.pathExtension.isEmpty ? "heic" : masterURL.pathExtension.lowercased(), nil, false)
      }

      let hasNonIdentityCrop: Bool = {
        guard let c = cropRect else { return false }
        return c.origin.x > 0.001 || c.origin.y > 0.001 || c.size.width < 0.999 || c.size.height < 0.999
      }()
      let hasRotation = abs(rotation) > 0.01
      let hasDateStamp = !dateStampText.isEmpty
      let withinMaxEdge = (maxEdge <= 0) || (srcInfo.width > 0 && srcInfo.height > 0 && max(srcInfo.width, srcInfo.height) <= maxEdge)
      let formatMatchesSource = (requestedFormat == srcInfo.format)

      // Fast-Path A1: Pure Original bit-for-bit pass-through (ZERO re-encode, 100% native iPhone Camera.app parity!)
      if isOriginalPassThrough && resolvedRawURL == nil && !wantsDepthBokeh && !hasNonIdentityCrop && !hasRotation && !mirror && !hasDateStamp && formatMatchesSource && withinMaxEdge && gainMapScale >= 0.999 {
        let byteSize = (try? FileManager.default.attributesOfItem(atPath: masterURL.path)[.size] as? NSNumber)?.intValue ?? 0
        if saveToLibrary {
          Self.requestPhotosAddAuthorization { granted in
            guard granted else {
              call.reject("Photos library add permission was denied", "PERMISSION_DENIED")
              return
            }
            PHPhotoLibrary.shared().performChanges({
              let req = PHAssetCreationRequest.forAsset()
              req.addResource(with: .photo, fileURL: masterURL, options: nil)
              if let liveURL = resolvedLiveVideoURL {
                let vidOpts = PHAssetResourceCreationOptions()
                vidOpts.shouldMoveFile = false
                req.addResource(with: .pairedVideo, fileURL: liveURL, options: vidOpts)
              }
            }) { success, error in
              if success {
                call.resolve([
                  "saved": true,
                  "width": srcInfo.width,
                  "height": srcInfo.height,
                  "byteSize": byteSize,
                  "format": requestedFormat,
                  "usedPassThrough": true,
                  "preservedGainMap": srcInfo.hasGainMap,
                ])
              } else {
                call.reject(error?.localizedDescription ?? "Failed to save photo to Photos", "SAVE_FAILED")
              }
            }
          }
        } else {
          do {
            let exportDir = try Self.exportCacheDirectory()
            let exportURL = exportDir.appendingPathComponent("trouvaille-\(UUID().uuidString.lowercased()).\(srcInfo.ext)")
            if FileManager.default.fileExists(atPath: exportURL.path) {
              try? FileManager.default.removeItem(at: exportURL)
            }
            try FileManager.default.copyItem(at: masterURL, to: exportURL)
            call.resolve([
              "saved": false,
              "fileUri": exportURL.absoluteString,
              "width": srcInfo.width,
              "height": srcInfo.height,
              "byteSize": byteSize,
              "format": requestedFormat,
              "usedPassThrough": true,
              "preservedGainMap": srcInfo.hasGainMap,
            ])
          } catch {
            call.reject(error.localizedDescription, "EXPORT_FAILED")
          }
        }
        return
      }

      // Decode full-res SDR Display P3 base explicitly (never auto-expand HDR into SDR film pipeline).
      let decodedBase: CIImage
      var gainMap: CIImage?
      if let rawURL = resolvedRawURL,
         let rawDecoded = Self.decodeRawWithDevelop(
           rawURL: rawURL,
           exposure: rawExp,
           highlights: rawHi,
           shadows: rawSh,
           noise: rawNoise,
           captureCrop: rawCaptureCrop,
           captureRotation: rawCaptureRotation,
           captureMirror: rawCaptureMirror
         ) {
        decodedBase = rawDecoded
        gainMap = nil
      } else {
        var decodeOpts: [CIImageOption: Any] = [.applyOrientationProperty: true]
        if #available(iOS 17.0, *) {
          decodeOpts[.expandToHDR] = false
        }
        guard let masterDecoded = CIImage(contentsOf: masterURL, options: decodeOpts) else {
          call.reject("Could not decode source master photo", "DECODE_FAILED")
          return
        }
        decodedBase = masterDecoded
        if #available(iOS 17.0, *), gainMapScale > 0.001 {
          gainMap = Self.loadBestGainMap(fromURL: masterURL)
        }
      }
      var maskImg: CIImage?
      if let maskUri = maskFileUri,
         !maskUri.isEmpty,
         let maskURL = trouvailleResolveLocalFileURL(maskUri),
         FileManager.default.fileExists(atPath: maskURL.path),
         let rawMask = CIImage(contentsOf: maskURL, options: [.applyOrientationProperty: true]) {
        let mNorm = rawMask.transformed(by: CGAffineTransform(translationX: -rawMask.extent.minX, y: -rawMask.extent.minY))
        if mNorm.extent.width > 1, mNorm.extent.height > 1, decodedBase.extent.width > 1, decodedBase.extent.height > 1 {
          let sx = decodedBase.extent.width / mNorm.extent.width
          let sy = decodedBase.extent.height / mNorm.extent.height
          maskImg = mNorm.transformed(by: CGAffineTransform(scaleX: sx, y: sy))
        }
      }

      var depthImg: CIImage?
      var isSubjectBokehMode = false
      if let dURL = resolvedDepthURL,
         let rawDepth = CIImage(contentsOf: dURL, options: [.applyOrientationProperty: true]) {
        let dNorm = rawDepth.transformed(by: CGAffineTransform(translationX: -rawDepth.extent.minX, y: -rawDepth.extent.minY))
        if dNorm.extent.width > 1, dNorm.extent.height > 1, decodedBase.extent.width > 1, decodedBase.extent.height > 1 {
          let sx = decodedBase.extent.width / dNorm.extent.width
          let sy = decodedBase.extent.height / dNorm.extent.height
          depthImg = dNorm.transformed(by: CGAffineTransform(scaleX: sx, y: sy))
        }
      } else if wantsDepthBokeh,
                let subjMask = self.resolveOrGenerateSubjectMaskCI(
                  sourceURL: masterURL,
                  baseDecoded: decodedBase,
                  maskFileUri: maskFileUri,
                  cacheKey: depthCacheKey
                ) {
        let sNorm = subjMask.transformed(by: CGAffineTransform(translationX: -subjMask.extent.minX, y: -subjMask.extent.minY))
        if sNorm.extent.width > 1, sNorm.extent.height > 1, decodedBase.extent.width > 1, decodedBase.extent.height > 1 {
          let sx = decodedBase.extent.width / sNorm.extent.width
          let sy = decodedBase.extent.height / sNorm.extent.height
          depthImg = sNorm.transformed(by: CGAffineTransform(scaleX: sx, y: sy))
          isSubjectBokehMode = true
        }
      }
      let hasDepthBokeh = wantsDepthBokeh && (depthImg != nil)

      var baseImg = Self.applyExportGeometry(to: decodedBase, crop: cropRect, rotationDeg: rotation, mirror: mirror)
      if let gm = gainMap {
        gainMap = Self.applyExportGeometry(to: gm, crop: cropRect, rotationDeg: rotation, mirror: mirror)
      }
      if let mi = maskImg {
        maskImg = Self.applyExportGeometry(to: mi, crop: cropRect, rotationDeg: rotation, mirror: mirror)
      }
      if let di = depthImg {
        depthImg = Self.applyExportGeometry(to: di, crop: cropRect, rotationDeg: rotation, mirror: mirror)
      }

      let longest = max(baseImg.extent.width, baseImg.extent.height)
      if maxEdge > 0 && longest > CGFloat(maxEdge) {
        let scale = CGFloat(maxEdge) / longest
        baseImg = Self.scaleImageLanczos(baseImg, scale: scale)
        if let gm = gainMap {
          gainMap = Self.scaleImageLanczos(gm, scale: scale)
        }
        if let mi = maskImg {
          maskImg = Self.scaleImageLanczos(mi, scale: scale)
        }
        if let di = depthImg {
          depthImg = Self.scaleImageLanczos(di, scale: scale)
        }
      }

      let outW = Int(round(baseImg.extent.width))
      let outH = Int(round(baseImg.extent.height))
      guard outW >= 2, outH >= 2 else {
        call.reject("Invalid output image dimensions", "EXPORT_FAILED")
        return
      }

      let p3Space = CGColorSpace(name: CGColorSpace.displayP3)
        ?? CGColorSpace(name: CGColorSpace.sRGB)
        ?? CGColorSpaceCreateDeviceRGB()

      let hasLut = (lutFloat32Base64?.isEmpty == false) || (lutBase64?.isEmpty == false)
      let hasFinishEffects: Bool = {
        guard let f = finishObj else { return false }
        return trouvailleJsDouble(f, "vignette", default: 0) > 0.001
          || trouvailleJsDouble(f, "ca", default: 0) > 0.001
          || trouvailleJsDouble(f, "cornerSoftness", default: 0) > 0.001
          || trouvailleJsDouble(f, "preGrainSoften", default: 0) > 0.001
          || trouvailleJsDouble(f, "detail", default: 0) > 0.001
          || trouvailleJsDouble(f, "skinFinish", default: 0) > 0.001
          || trouvailleJsDouble(f, "halation", default: 0) > 0.001
          || trouvailleJsDouble(f, "bloom", default: 0) > 0.001
          || trouvailleJsDouble(f, "grain", default: 0) > 0.001
          || trouvailleJsBool(f, "ccdMode", default: false)
          || trouvailleJsBool(f, "flashFired", default: false)
          || trouvailleJsDouble(f, "leakMode", default: 0) > 0.5
          || trouvailleJsDouble(f, "flareMode", default: 0) > 0.5
          || trouvailleJsDouble(f, "lensMode", default: 0) > 0.5
          || trouvailleJsDouble(f, "smartLocalContrast", default: 0) > 0.001
          || trouvailleJsDouble(f, "clarity", default: 0) > 0.001
          || trouvailleJsDouble(f, "opticalToe", default: 0) > 0.001
          || trouvailleJsDouble(f, "proToneStrength", default: 0) > 0.001
      }()
      let needsFilmPipeline = hasDepthBokeh || (!isOriginalPassThrough
        && (hasLut || hasFinishEffects || halation > 0.005 || bloom > 0.005 || grain > 0.005 || vignette > 0.001 || smartLight || sharpenDetail > 0.001))

      var outputImg = baseImg
      var retainedMetalTex: MTLTexture?
      var exportLutPair: (texture: MTLTexture, size: Int)?

      // Fast-Path B: Filtered / Film Stock — Native 16-bit half-float Metal pipeline
      if needsFilmPipeline {
        var didRunMetal = false
        if let pipeline = self.metalFilmPipeline,
           let dev = self.metalDevice,
           let queue = self.metalQueue,
           let metalCI = self.metalCIContext {
          var lutPair: (texture: MTLTexture, size: Int)?
          if let f32 = lutFloat32Base64, !f32.isEmpty {
            lutPair = pipeline.makeFloatLutTexture(fromFloat32Base64: f32, dimension: lutDimension)
          }
          if lutPair == nil, let u8 = lutBase64, !u8.isEmpty {
            lutPair = pipeline.makeLutTexture(fromCubeBase64: u8)
          }
          exportLutPair = lutPair

          let ioDesc = MTLTextureDescriptor.texture2DDescriptor(
            pixelFormat: .rgba16Float,
            width: outW,
            height: outH,
            mipmapped: false
          )
          ioDesc.storageMode = .private
          ioDesc.usage = [.shaderRead, .shaderWrite, .renderTarget]

          if let ioTex = dev.makeTexture(descriptor: ioDesc),
             let cb = queue.makeCommandBuffer() {
            let bounds = CGRect(x: 0, y: 0, width: outW, height: outH)
            metalCI.render(baseImg, to: ioTex, commandBuffer: cb, bounds: bounds, colorSpace: p3Space)

            // Phase C2: Apply true optical disc-of-confusion bokeh BEFORE film grading & grain
            var filmSourceTex: MTLTexture = ioTex
            var bokehTexRetain: MTLTexture?
            if hasDepthBokeh, let di = depthImg, let stillV3 = self.stillV3Pipeline {
              let dW = max(16, outW / 2)
              let dH = max(16, outH / 2)
              let dDesc = MTLTextureDescriptor.texture2DDescriptor(
                pixelFormat: .rgba8Unorm,
                width: dW,
                height: dH,
                mipmapped: false
              )
              dDesc.storageMode = .private
              dDesc.usage = [.shaderRead, .shaderWrite, .renderTarget]
              if let depthTex = dev.makeTexture(descriptor: dDesc),
                 let bokehTex = dev.makeTexture(descriptor: ioDesc),
                 di.extent.width > 1, di.extent.height > 1 {
                let normD = di.transformed(by: CGAffineTransform(translationX: -di.extent.minX, y: -di.extent.minY))
                let scaledD = normD.transformed(by: CGAffineTransform(
                  scaleX: CGFloat(dW) / normD.extent.width,
                  y: CGFloat(dH) / normD.extent.height
                ))
                let linearDepthSpace = CGColorSpace(name: CGColorSpace.linearSRGB)
                  ?? CGColorSpaceCreateDeviceRGB()
                metalCI.render(
                  scaledD,
                  to: depthTex,
                  commandBuffer: cb,
                  bounds: CGRect(x: 0, y: 0, width: dW, height: dH),
                  colorSpace: linearDepthSpace
                )
                if stillV3.encodeOpticalBokeh(
                  source: ioTex,
                  destination: bokehTex,
                  depth: depthTex,
                  focusX: Float(depthFocusX),
                  focusY: Float(depthFocusY),
                  aperture: Float(depthAperture),
                  subjectMode: isSubjectBokehMode,
                  commandBuffer: cb
                ) {
                  filmSourceTex = bokehTex
                  bokehTexRetain = bokehTex
                }
              }
            }

            if let finish = finishObj, let stillV3 = self.stillV3Pipeline {
              var maskTex: MTLTexture?
              if let mi = maskImg {
                let maskW = max(4, outW / 4)
                let maskH = max(4, outH / 4)
                let mDesc = MTLTextureDescriptor.texture2DDescriptor(
                  pixelFormat: .rgba8Unorm,
                  width: maskW,
                  height: maskH,
                  mipmapped: false
                )
                mDesc.storageMode = .private
                mDesc.usage = [.shaderRead, .shaderWrite, .renderTarget]
                if let mTex = dev.makeTexture(descriptor: mDesc), mi.extent.width > 1, mi.extent.height > 1 {
                  let normM = mi.transformed(by: CGAffineTransform(translationX: -mi.extent.minX, y: -mi.extent.minY))
                  let scaledM = normM.transformed(by: CGAffineTransform(
                    scaleX: CGFloat(maskW) / normM.extent.width,
                    y: CGFloat(maskH) / normM.extent.height
                  ))
                  let linearMaskSpace = CGColorSpace(name: CGColorSpace.linearSRGB)
                    ?? CGColorSpaceCreateDeviceRGB()
                  metalCI.render(
                    scaledM,
                    to: mTex,
                    commandBuffer: cb,
                    bounds: CGRect(x: 0, y: 0, width: maskW, height: maskH),
                    colorSpace: linearMaskSpace
                  )
                  maskTex = mTex
                }
              }

              var fx: Float = 0.0
              var fy: Float = 0.0
              var fw: Float = 1.0
              var fh: Float = 1.0
              if let rectArr = finish["frameRect"] as? [Any], rectArr.count >= 4 {
                let asFloat: (Any, Float) -> Float = { val, def in
                  if let d = val as? Double { return Float(d) }
                  if let i = val as? Int { return Float(i) }
                  if let n = val as? NSNumber { return n.floatValue }
                  return def
                }
                fx = asFloat(rectArr[0], 0.0)
                fy = asFloat(rectArr[1], 0.0)
                fw = asFloat(rectArr[2], 1.0)
                fh = asFloat(rectArr[3], 1.0)
              }

              let stillUniforms = TrouvailleStillUniforms(
                u0: SIMD4<Float>(
                  Float(outW),
                  Float(outH),
                  Float(trouvailleJsDouble(finish, "seed", default: 73.0)),
                  lutPair != nil ? 1.0 : 0.0
                ),
                u1: SIMD4<Float>(fx, 1.0 - fy - fh, fw, fh),
                u2: SIMD4<Float>(
                  Float(trouvailleJsDouble(finish, "vignette", default: vignette)),
                  Float(trouvailleJsDouble(finish, "ca", default: 0.0)),
                  Float(trouvailleJsDouble(finish, "cornerSoftness", default: 0.0)),
                  Float(trouvailleJsDouble(finish, "preGrainSoften", default: preGrainSoften))
                ),
                u3: SIMD4<Float>(
                  Float(trouvailleJsDouble(finish, "detail", default: sharpenDetail)),
                  Float(trouvailleJsDouble(finish, "skinFinish", default: 0.0)),
                  Float(trouvailleJsDouble(finish, "halation", default: halation)),
                  Float(trouvailleJsDouble(finish, "bloom", default: bloom))
                ),
                u4: SIMD4<Float>(
                  Float(trouvailleJsDouble(finish, "grain", default: grain)),
                  Float(trouvailleJsDouble(finish, "grainSize", default: 1.0)),
                  Float(trouvailleJsDouble(finish, "colorGrain", default: 0.14)),
                  trouvailleJsBool(finish, "mono", default: false) ? 1.0 : 0.0
                ),
                u5: SIMD4<Float>(
                  trouvailleJsBool(finish, "ccdMode", default: false) ? 1.0 : 0.0,
                  trouvailleJsBool(finish, "flashFired", default: flashFired) ? 1.0 : 0.0,
                  Float(trouvailleJsDouble(finish, "flashFalloffEV", default: 0.85)),
                  maskTex != nil ? 1.0 : 0.0
                ),
                u6: SIMD4<Float>(
                  Float(trouvailleJsDouble(finish, "leakMode", default: 0.0)),
                  Float(trouvailleJsDouble(finish, "leakStrength", default: 0.0)),
                  Float(trouvailleJsDouble(finish, "flareMode", default: 0.0)),
                  Float(trouvailleJsDouble(finish, "flareStrength", default: 0.0))
                ),
                u7: SIMD4<Float>(
                  Float(trouvailleJsDouble(finish, "lensMode", default: 0.0)),
                  Float(trouvailleJsDouble(finish, "lensStrength", default: 0.0)),
                  Float(lutPair?.size ?? lutDimension),
                  trouvailleJsBool(finish, "wideColor", default: false) ? 1.0 : 0.0
                ),
                u8: SIMD4<Float>(
                  Float(trouvailleJsDouble(finish, "smartLocalContrast", default: 0.0)),
                  Float(trouvailleJsDouble(finish, "clarity", default: 0.0)),
                  Float(trouvailleJsDouble(finish, "opticalToe", default: 0.0)),
                  Float(trouvailleJsDouble(finish, "proToneStrength", default: 0.0))
                ),
                u9: .zero
              )

              if stillV3.render(
                source: filmSourceTex,
                destination: ioTex,
                lut: lutPair?.texture,
                mask: maskTex,
                uniforms: stillUniforms,
                setupCommandBuffer: cb
              ) {
                if let mtlCI = CIImage(mtlTexture: ioTex, options: [.colorSpace: p3Space]) {
                  outputImg = mtlCI.cropped(to: bounds)
                  retainedMetalTex = ioTex
                  didRunMetal = true
                }
              }
            } else if bokehTexRetain != nil && !hasLut && halation <= 0.005 && bloom <= 0.005 && grain <= 0.005 && vignette <= 0.001 && !smartLight && sharpenDetail <= 0.001 {
              cb.commit()
              cb.waitUntilCompleted()
              if cb.error == nil, let bTex = bokehTexRetain, let mtlCI = CIImage(mtlTexture: bTex, options: [.colorSpace: p3Space]) {
                outputImg = mtlCI.cropped(to: bounds)
                retainedMetalTex = bTex
                didRunMetal = true
              }
            } else {
              var smartLightUniform: SIMD4<Float> = smartLight
                ? TrouvailleSmartLightAnalyzer.analyzeStillImage(
                    baseImg,
                    ciContext: self.ciContext,
                    shadowScale: Float(smartLightScale),
                    flashFired: flashFired
                  )
                : .zero
              // Per-stock organic film micro-contrast driven by JS organicClarity (0.0 on Original).
              smartLightUniform.w = (lutPair != nil) ? Float(organicClarity) : 0.0

              let shortEdge = max(1.0, min(Float(outW), Float(outH)))
              let blurRadiusPx = max(1.2, (shortEdge / 1080.0) * 3.2)
              let seedVal = Float((UInt(bitPattern: masterURL.lastPathComponent.hashValue) % 4093) + 1)
              let effSoften: Float = grain > 0.005 ? Float(preGrainSoften) : 0.0

              let uniforms = TrouvailleFilmUniforms(
                srcSize: SIMD2<Float>(Float(outW), Float(outH)),
                dstSize: SIMD2<Float>(Float(outW), Float(outH)),
                cropTransform: SIMD4<Float>(1.0, 1.0, 0.0, 0.0),
                effectsA: SIMD4<Float>(Float(vignette), Float(halation), Float(bloom), Float(grain)),
                effectsB: SIMD4<Float>(effSoften, 0.0, 0.18, 0.0),
                motionAndFlags: SIMD4<Float>(0.0, 0.0, 0.0, lutPair != nil ? 1.0 : 0.0),
                extra: SIMD4<Float>(seedVal, Float(lutPair?.size ?? lutDimension), blurRadiusPx, 0.0),
                smartLight: smartLightUniform,
                finishB: SIMD4<Float>(Float(sharpenDetail), Float(grainSizeRatio), 0.0, (finishObj.map { trouvailleJsBool($0, "wideColor", default: false) } ?? false) ? 1.0 : 0.0),
                tonePad: .zero
              )

              if pipeline.encodeStillTexture(
                sourceTexture: filmSourceTex,
                destinationTexture: ioTex,
                lutTexture: lutPair?.texture,
                uniforms: uniforms,
                commandBuffer: cb
              ) {
                cb.commit()
                cb.waitUntilCompleted()
                if cb.error == nil, let mtlCI = CIImage(mtlTexture: ioTex, options: [.colorSpace: p3Space]) {
                  outputImg = mtlCI.cropped(to: bounds)
                  retainedMetalTex = ioTex
                  didRunMetal = true
                }
              }
            }
          }
        }

        // CoreImage fallback if Metal device/pipeline unavailable (e.g., iOS Simulator software GPU)
        if !didRunMetal {
          var ciCubeData: Data?
          var ciCubeDim = lutDimension
          if let f32 = lutFloat32Base64, !f32.isEmpty,
             let raw = Data(base64Encoded: f32, options: .ignoreUnknownCharacters),
             raw.count == lutDimension * lutDimension * lutDimension * 16 {
            ciCubeData = raw
          } else if let u8 = lutBase64, !u8.isEmpty,
                    let raw = Data(base64Encoded: u8, options: .ignoreUnknownCharacters),
                    raw.count == 33 * 33 * 33 * 4 {
            let n = 33
            ciCubeDim = n
            var floats = [Float](repeating: 0, count: n * n * n * 4)
            let inv255: Float = 1.0 / 255.0
            raw.withUnsafeBytes { buf in
              guard let src = buf.bindMemory(to: UInt8.self).baseAddress else { return }
              for b in 0..<n {
                for g in 0..<n {
                  for r in 0..<n {
                    let sIdx = ((g * n + b) * n + r) * 4
                    let dIdx = ((b * n + g) * n + r) * 4
                    floats[dIdx] = Float(src[sIdx]) * inv255
                    floats[dIdx + 1] = Float(src[sIdx + 1]) * inv255
                    floats[dIdx + 2] = Float(src[sIdx + 2]) * inv255
                    floats[dIdx + 3] = 1.0
                  }
                }
              }
            }
            ciCubeData = floats.withUnsafeBufferPointer { Data(buffer: $0) }
          }
          if let ciCubeData, let cubeFilter = CIFilter(name: "CIColorCubeWithColorSpace") {
            cubeFilter.setValue(outputImg, forKey: kCIInputImageKey)
            cubeFilter.setValue(ciCubeDim, forKey: "inputCubeDimension")
            cubeFilter.setValue(ciCubeData, forKey: "inputCubeData")
            cubeFilter.setValue(p3Space, forKey: "inputColorSpace")
            if let out = cubeFilter.outputImage { outputImg = out.cropped(to: baseImg.extent) }
          }
          if vignette > 0.001, let vigFilter = CIFilter(name: "CIVignette") {
            vigFilter.setValue(outputImg, forKey: kCIInputImageKey)
            vigFilter.setValue(vignette * 0.9, forKey: kCIInputIntensityKey)
            vigFilter.setValue(1.6, forKey: kCIInputRadiusKey)
            if let out = vigFilter.outputImage { outputImg = out.cropped(to: baseImg.extent) }
          }
        }
      }

      if hasDateStamp {
        outputImg = Self.compositeDateStamp(
          onto: outputImg,
          text: dateStampText,
          color: dateStampColor,
          position: dateStampPosition,
          style: dateStampStyle
        )
      }

      let finalGainMap = Self.attenuateGainMap(gainMap, scale: gainMapScale)
      let wantsGradedLivePair = saveToLibrary && resolvedLiveVideoURL != nil && requestedFormat != "png"
      let liveAssetId: String? = wantsGradedLivePair ? UUID().uuidString : nil
      let mergedMeta = Self.buildPreservedMetadata(
        sourceMetadata: srcInfo.properties,
        stockName: stockName,
        width: outW,
        height: outH,
        preserveHdrMetadata: finalGainMap != nil,
        livePhotoAssetIdentifier: liveAssetId
      )
      outputImg = outputImg.settingProperties(mergedMeta)

      let effectiveQuality: CGFloat = Self.effectiveEncodingQuality(format: requestedFormat, requested: quality)
      // Keep Metal output texture alive until CoreImage finishes reading and encoding pixels.
      let encoded = withExtendedLifetime(retainedMetalTex) {
        self.encodeImageWithGainMap(
          image: outputImg,
          gainMap: finalGainMap,
          format: requestedFormat,
          quality: effectiveQuality,
          colorSpace: p3Space
        )
      }
      var gradedLiveURL: URL?
      if wantsGradedLivePair,
         let liveSrc = resolvedLiveVideoURL,
         let assetId = liveAssetId,
         let sharedPipeline = self.metalFilmPipeline,
         let liveExportPipeline = TrouvailleMetalFilmPipeline(
           device: sharedPipeline.device,
           commandQueue: sharedPipeline.commandQueue
         ) {
        let wideCol = finishObj.map { trouvailleJsBool($0, "wideColor", default: false) } ?? false
        let tempLiveURL = FileManager.default.temporaryDirectory.appendingPathComponent("trouvaille-live-\(assetId).mov")
        gradedLiveURL = TrouvailleLivePhotoPipeline.gradeCompanionMovie(
          sourceURL: liveSrc,
          outputURL: tempLiveURL,
          assetIdentifier: assetId,
          pipeline: liveExportPipeline,
          lutTexture: exportLutPair?.texture,
          lutSize: exportLutPair?.size ?? lutDimension,
          vignette: Float(vignette),
          halation: Float(halation),
          bloom: Float(bloom),
          grain: Float(grain),
          preGrainSoften: Float(preGrainSoften),
          organicClarity: Float(organicClarity),
          wideColor: wideCol,
          crop: cropRect,
          rotationDeg: Int(round(rotation)),
          mirror: mirror
        )
      }
      self.ciContext.clearCaches()

      guard let encoded else {
        if let gl = gradedLiveURL { try? FileManager.default.removeItem(at: gl) }
        call.reject("Could not encode exported photo", "ENCODE_FAILED")
        return
      }

      if saveToLibrary {
        Self.requestPhotosAddAuthorization { granted in
          guard granted else {
            if let gl = gradedLiveURL { try? FileManager.default.removeItem(at: gl) }
            call.reject("Photos library add permission was denied", "PERMISSION_DENIED")
            return
          }
          PHPhotoLibrary.shared().performChanges({
            let request = PHAssetCreationRequest.forAsset()
            let options = PHAssetResourceCreationOptions()
            options.uniformTypeIdentifier = encoded.uti
            request.addResource(with: .photo, data: encoded.data, options: options)
            if let pairedMovie = gradedLiveURL {
              let vidOpts = PHAssetResourceCreationOptions()
              vidOpts.shouldMoveFile = true
              request.addResource(with: .pairedVideo, fileURL: pairedMovie, options: vidOpts)
            }
          }) { success, error in
            if let gl = gradedLiveURL, FileManager.default.fileExists(atPath: gl.path) {
              try? FileManager.default.removeItem(at: gl)
            }
            if success {
              call.resolve([
                "saved": true,
                "width": outW,
                "height": outH,
                "byteSize": encoded.data.count,
                "format": encoded.format,
                "usedPassThrough": false,
                "preservedGainMap": encoded.preservedGainMap,
              ])
            } else {
              call.reject(error?.localizedDescription ?? "Failed to save photo to Photos", "SAVE_FAILED")
            }
          }
        }
      } else {
        do {
          let exportDir = try Self.exportCacheDirectory()
          let exportURL = exportDir.appendingPathComponent("trouvaille-\(UUID().uuidString.lowercased()).\(encoded.ext)")
          try encoded.data.write(to: exportURL, options: .atomic)
          call.resolve([
            "saved": false,
            "fileUri": exportURL.absoluteString,
            "width": outW,
            "height": outH,
            "byteSize": encoded.data.count,
            "format": encoded.format,
            "usedPassThrough": false,
            "preservedGainMap": encoded.preservedGainMap,
          ])
        } catch {
          call.reject(error.localizedDescription, "EXPORT_FAILED")
        }
      }
    }
  }

  @objc func storeImportedPhotoNative(_ call: CAPPluginCall) {
    guard let raw = call.getString("base64Data"), !raw.isEmpty else {
      call.reject("Missing base64Data", "INVALID_IMAGE")
      return
    }
    let reqExt = (call.getString("ext") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let rawCaptureId = call.getString("captureId") ?? UUID().uuidString.lowercased()
    let safeCaptureId = Self.sanitizedFileId(rawCaptureId)

    processingQueue.async { [weak self] in
      guard let self else {
        call.reject("IMPORT_FAILED")
        return
      }
      let payload: String
      if let comma = raw.firstIndex(of: ",") {
        payload = String(raw[raw.index(after: comma)...])
      } else {
        payload = raw
      }
      guard let rawData = Data(base64Encoded: payload, options: .ignoreUnknownCharacters), !rawData.isEmpty else {
        call.reject("Could not decode imported photo data", "INVALID_IMAGE")
        return
      }

      let p3Space = CGColorSpace(name: CGColorSpace.displayP3)
        ?? CGColorSpace(name: CGColorSpace.sRGB)
        ?? CGColorSpaceCreateDeviceRGB()

      var outW = 0
      var outH = 0
      var fileExt = (reqExt == "heic" || reqExt == "heif" || reqExt == "png" || reqExt == "jpg" || reqExt == "jpeg")
        ? (reqExt == "jpeg" ? "jpg" : (reqExt == "heif" ? "heic" : reqExt))
        : "jpg"
      var previewJpeg: Data?
      var importedDepthPng: Data?

      if let src = CGImageSourceCreateWithData(rawData as CFData, nil) {
        let info = Self.inspectImageSource(src)
        if info.width > 0 && info.height > 0 {
          outW = info.width
          outH = info.height
        }
        if !info.ext.isEmpty {
          fileExt = info.ext
        }
        let thumbOpts: [CFString: Any] = [
          kCGImageSourceCreateThumbnailFromImageAlways: true,
          kCGImageSourceThumbnailMaxPixelSize: 1440,
          kCGImageSourceCreateThumbnailWithTransform: true,
          kCGImageSourceShouldCacheImmediately: true,
        ]
        if let thumbCG = CGImageSourceCreateThumbnailAtIndex(src, 0, thumbOpts as CFDictionary) {
          let thumbCI = CIImage(cgImage: thumbCG)
          previewJpeg = self.ciContext.jpegRepresentation(
            of: thumbCI,
            colorSpace: p3Space,
            options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.86]
          )
        }
        let rawAux = (CGImageSourceCopyAuxiliaryDataInfoAtIndex(src, 0, kCGImageAuxiliaryDataTypeDisparity) as? [AnyHashable: Any])
          ?? (CGImageSourceCopyAuxiliaryDataInfoAtIndex(src, 0, kCGImageAuxiliaryDataTypeDepth) as? [AnyHashable: Any])
        if let auxDict = rawAux,
           let auxDepth = try? AVDepthData(fromDictionaryRepresentation: auxDict) {
          importedDepthPng = self.encodeNormalizedDepthMapPng(
            from: auxDepth,
            metadata: info.properties ?? [:],
            crop: nil,
            rotationDeg: 0,
            mirror: false,
            expectedPortrait: (outW > 0 && outH > 0) ? (outH > outW) : nil
          )
        }
      }

      if previewJpeg == nil || outW <= 0 || outH <= 0 {
        if let ciImg = CIImage(data: rawData, options: [.applyOrientationProperty: true]) {
          let norm = ciImg.transformed(by: CGAffineTransform(translationX: -ciImg.extent.minX, y: -ciImg.extent.minY))
          if outW <= 0 || outH <= 0 {
            outW = Int(round(norm.extent.width))
            outH = Int(round(norm.extent.height))
          }
          if previewJpeg == nil,
             let sidecar = self.makePreviewSidecar(from: norm, maxEdge: 1440, quality: 0.86, colorSpace: p3Space) {
            previewJpeg = sidecar.jpeg
          }
        }
      }

      do {
        let dir = try trouvailleDocumentsSubdir("photos")
        let masterFilename = "\(safeCaptureId)-master.\(fileExt)"
        let masterURL = dir.appendingPathComponent(masterFilename)
        try rawData.write(to: masterURL, options: .atomic)

        var depthFileUri: String?
        if let dPng = importedDepthPng {
          let depthURL = dir.appendingPathComponent("\(safeCaptureId)-depth.png")
          if (try? dPng.write(to: depthURL, options: .atomic)) != nil {
            depthFileUri = depthURL.absoluteString
          }
        }

        let previewWebPath: String
        if let previewBytes = previewJpeg {
          let previewFilename = "\(safeCaptureId)-preview.jpg"
          let previewURL = dir.appendingPathComponent(previewFilename)
          try previewBytes.write(to: previewURL, options: .atomic)
          previewWebPath = "trouvaille-cam://media/photos/\(previewFilename)"
        } else {
          previewWebPath = "trouvaille-cam://media/photos/\(masterFilename)"
        }

        var resp: [String: Any] = [
          "photoFileUri": masterURL.absoluteString,
          "masterFileUri": masterURL.absoluteString,
          "photoWebPath": previewWebPath,
          "previewWebPath": previewWebPath,
          "width": outW,
          "height": outH,
        ]
        if let depthFileUri {
          resp["depthFileUri"] = depthFileUri
        }
        call.resolve(resp)
      } catch {
        call.reject(error.localizedDescription, "IMPORT_FAILED")
      }
    }
  }

  // MARK: - Pre-Configured Video Mode & Native 10-Bit HEVC / AutoMotion 180° Recording

  @objc func prepareVideoMode(_ call: CAPPluginCall) {
    let enabled = call.getBool("enabled") ?? true
    let withAudio = call.getBool("withAudio") ?? true
    let rawFps = call.getInt("fps") ?? Int(call.getDouble("fps") ?? 24)
    let fps = trouvailleSnapCadenceFps(Double(rawFps))
    let autoMotion180 = call.getBool("autoMotion180") ?? false
    let appleLog = call.getBool("appleLog") ?? false

    if !enabled {
      sessionQueue.async { [weak self] in
        self?.teardownPreparedVideoModeOnSessionQueue()
        call.resolve(["ready": false, "hasAudio": false])
      }
      return
    }

    let proceed: (Bool) -> Void = { canRecordAudio in
      self.sessionQueue.async { [weak self] in
        guard let self else {
          call.resolve(["ready": false, "hasAudio": false])
          return
        }
        let hasAudio = self.applyPreparedVideoModeOnSessionQueue(
          withAudio: canRecordAudio,
          fps: fps,
          autoMotion180: autoMotion180,
          appleLog: appleLog
        )
        call.resolve(["ready": true, "hasAudio": hasAudio])
      }
    }

    if withAudio {
      let audioStatus = AVCaptureDevice.authorizationStatus(for: .audio)
      if audioStatus == .notDetermined {
        AVCaptureDevice.requestAccess(for: .audio) { granted in
          proceed(granted)
        }
        return
      }
      proceed(audioStatus == .authorized)
    } else {
      proceed(false)
    }
  }

  private func restoreAppleLogFormatIfNeededOnSessionQueue() {
    let wasActive = (savedPhotoFormatBeforeLog != nil) || lockedAppleLogActive()
    guard wasActive else { return }

    if let session = captureSession {
      session.beginConfiguration()
      if session.canSetSessionPreset(.photo) {
        session.sessionPreset = .photo
      }
      session.commitConfiguration()
    }
    if let device = currentDevice {
      do {
        try device.lockForConfiguration()
        if let prior = savedPhotoFormatBeforeLog, device.formats.contains(prior) {
          device.activeFormat = prior
        }
        if device.activeFormat.supportedColorSpaces.contains(.P3_D65) {
          device.activeColorSpace = .P3_D65
        }
        device.unlockForConfiguration()
      } catch {
        // Best-effort format/color-space restore.
      }
      if let pOut = photoOutput {
        configurePhotoOutputCapabilities(pOut: pOut, device: device, profile: captureProfile, highRes: highResExportEnabled, targetMegapixels: targetMegapixels)
      }
    }
    savedPhotoFormatBeforeLog = nil
    cameraStateLock.lock()
    sharedAppleLogActive = false
    cameraStateLock.unlock()
  }

  @discardableResult
  private func applyPreparedVideoModeOnSessionQueue(withAudio: Bool, fps: Int, autoMotion180: Bool, appleLog: Bool = false) -> Bool {
    guard let session = captureSession, let device = currentDevice else { return false }
    videoModePrepared = true
    videoModeRequestedFps = fps
    videoModeAutoMotion180 = autoMotion180
    videoModeAppleLog = appleLog

    if appleLog, #available(iOS 17.0, *), deviceSupportsAppleLog(device) {
      let targetFpsDouble = Double(fps)
      let logFormats = device.formats.filter { format in
        let dims = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
        return dims.width >= 3840 && format.supportedColorSpaces.contains(.appleLog)
      }
      let fpsMatched = logFormats.filter { format in
        format.videoSupportedFrameRateRanges.contains { range in
          targetFpsDouble >= range.minFrameRate - 0.01 && targetFpsDouble <= range.maxFrameRate + 0.01
        }
      }
      let pool = fpsMatched.isEmpty ? logFormats : fpsMatched
      let bestLogFormat = pool.max { a, b in
        let da = CMVideoFormatDescriptionGetDimensions(a.formatDescription)
        let db = CMVideoFormatDescriptionGetDimensions(b.formatDescription)
        let a10 = CMFormatDescriptionGetMediaSubType(a.formatDescription) == kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange
        let b10 = CMFormatDescriptionGetMediaSubType(b.formatDescription) == kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange
        if a10 != b10 { return !a10 && b10 }
        return Int64(da.width) * Int64(da.height) < Int64(db.width) * Int64(db.height)
      }
      if let bestLogFormat {
        if savedPhotoFormatBeforeLog == nil {
          savedPhotoFormatBeforeLog = device.activeFormat
        }
        session.beginConfiguration()
        session.sessionPreset = .inputPriority
        session.commitConfiguration()
        do {
          try device.lockForConfiguration()
          device.activeFormat = bestLogFormat
          device.activeColorSpace = .appleLog
          device.unlockForConfiguration()
          cameraStateLock.lock()
          sharedAppleLogActive = true
          cameraStateLock.unlock()
        } catch {
          restoreAppleLogFormatIfNeededOnSessionQueue()
        }
      } else {
        restoreAppleLogFormatIfNeededOnSessionQueue()
      }
    } else {
      restoreAppleLogFormatIfNeededOnSessionQueue()
    }

    // Request 10-bit 4:2:0 video output in Video Mode on iOS 16+ so HEVC Main10 gets true >8-bit source gradation.
    if #available(iOS 16.0, *), let vOut = videoOutput {
      let tenBitFmt = kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange
      if vOut.availableVideoPixelFormatTypes.contains(tenBitFmt) {
        let curFmt = (vOut.videoSettings?[kCVPixelBufferPixelFormatTypeKey as String] as? NSNumber)?.uint32Value
        if curFmt != tenBitFmt {
          vOut.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: tenBitFmt]
        }
      }
    }

    // Pre-configure stabilization BEFORE tapping Record so framing never jumps mid-take.
    if let conn = videoOutput?.connection(with: .video), conn.isVideoStabilizationSupported {
      conn.preferredVideoStabilizationMode = .cinematic
      if conn.activeVideoStabilizationMode == .off {
        conn.preferredVideoStabilizationMode = .auto
      }
    }

    // Remove any Live Photo audio input before attaching full video recording audio.
    if let lpIn = livePhotoAudioInput {
      session.beginConfiguration()
      if session.inputs.contains(lpIn) { session.removeInput(lpIn) }
      session.commitConfiguration()
      livePhotoAudioInput = nil
    }
    // Pre-configure AVAudioSession with .mixWithOthers so background music never cuts out and Record starts in 0ms.
    var audioAttached = (audioInput != nil && audioOutput != nil)
    if withAudio && !audioAttached {
      do {
        let audioSession = AVAudioSession.sharedInstance()
        try audioSession.setCategory(
          .playAndRecord,
          mode: .videoRecording,
          options: [.mixWithOthers, .defaultToSpeaker, .allowBluetoothA2DP]
        )
        try audioSession.setActive(true)
        if let mic = AVCaptureDevice.default(for: .audio) {
          let aIn = try AVCaptureDeviceInput(device: mic)
          let aOut = AVCaptureAudioDataOutput()
          aOut.setSampleBufferDelegate(self, queue: audioQueue)
          session.beginConfiguration()
          if session.canAddInput(aIn) && session.canAddOutput(aOut) {
            session.addInput(aIn)
            session.addOutput(aOut)
            audioInput = aIn
            audioOutput = aOut
            audioAttached = true
          }
          session.commitConfiguration()
        }
      } catch {
        audioAttached = false
      }
    } else if !withAudio && audioAttached {
      detachAudioOnSessionQueue()
      audioAttached = false
    }

    // Configure smooth AF + optional Kino AutoMotion 180° shutter bias.
    configureVideoCadenceAndAutoMotion(device: device, fps: fps, autoMotion180: autoMotion180)
    videoModeAudioReady = audioAttached
    return audioAttached
  }

  private func detachAudioOnSessionQueue() {
    if let session = captureSession, (audioInput != nil || audioOutput != nil) {
      session.beginConfiguration()
      if let aIn = audioInput, session.inputs.contains(aIn) {
        session.removeInput(aIn)
      }
      if let aOut = audioOutput {
        aOut.setSampleBufferDelegate(nil, queue: nil)
        if session.outputs.contains(aOut) {
          session.removeOutput(aOut)
        }
      }
      session.commitConfiguration()
    }
    audioInput = nil
    audioOutput = nil
    videoModeAudioReady = false
  }

  private func teardownPreparedVideoModeOnSessionQueue() {
    videoModePrepared = false
    videoModeAutoMotion180 = false
    videoModeAppleLog = false
    restoreAppleLogFormatIfNeededOnSessionQueue()
    detachAudioOnSessionQueue()

    if let vOut = videoOutput {
      let curFmt = (vOut.videoSettings?[kCVPixelBufferPixelFormatTypeKey as String] as? NSNumber)?.uint32Value
      if curFmt != kCVPixelFormatType_32BGRA {
        vOut.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
      }
    }
    videoDataQueue.async { [weak self] in
      self?.videoHalfPool = nil
      self?.videoHalfPoolWidth = 0
      self?.videoHalfPoolHeight = 0
    }

    if let conn = videoOutput?.connection(with: .video), conn.isVideoStabilizationSupported {
      conn.preferredVideoStabilizationMode = .off
    }
    if let device = currentDevice {
      do {
        try device.lockForConfiguration()
        device.activeVideoMinFrameDuration = .invalid
        device.activeVideoMaxFrameDuration = .invalid
        if device.isSmoothAutoFocusSupported {
          device.isSmoothAutoFocusEnabled = false
        }
        if !isFocusExposureLocked && device.isExposureModeSupported(.continuousAutoExposure) {
          device.exposureMode = .continuousAutoExposure
        }
        device.unlockForConfiguration()
      } catch {
        // Best-effort restore.
      }
    }
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  @discardableResult
  private func configureVideoCadenceAndAutoMotion(device: AVCaptureDevice, fps: Int, autoMotion180: Bool) -> Bool {
    var needsSoftwarePacing = false
    do {
      try device.lockForConfiguration()
      if device.isSmoothAutoFocusSupported {
        device.isSmoothAutoFocusEnabled = true
      }
      let targetFpsDouble = Double(fps)
      let supportsFps = device.activeFormat.videoSupportedFrameRateRanges.contains { range in
        targetFpsDouble >= range.minFrameRate - 0.01 && targetFpsDouble <= range.maxFrameRate + 0.01
      }
      if supportsFps {
        let frameDuration = CMTime(value: 1, timescale: CMTimeScale(fps))
        device.activeVideoMinFrameDuration = frameDuration
        device.activeVideoMaxFrameDuration = frameDuration
      } else {
        needsSoftwarePacing = true
      }

      // Kino-style AutoMotion 180° shutter bias: bias exposure duration toward 1/(2*fps) within safe ISO headroom.
      if autoMotion180 && device.isExposureModeSupported(.custom) {
        let idealShutterSec = 1.0 / Double(max(18, fps) * 2)
        let fmt = device.activeFormat
        let minDur = CMTimeGetSeconds(fmt.minExposureDuration)
        let maxDur = CMTimeGetSeconds(fmt.maxExposureDuration)
        if idealShutterSec >= minDur && idealShutterSec <= maxDur {
          let curDur = CMTimeGetSeconds(device.exposureDuration)
          let curIso = Double(device.iso)
          if curDur.isFinite && curDur > 0 && curIso.isFinite && curIso > 0 {
            let desiredIso = curIso * (curDur / idealShutterSec)
            let safeMaxIso = Double(min(fmt.maxISO, 1600.0))
            let safeMinIso = Double(fmt.minISO)
            if desiredIso >= safeMinIso && desiredIso <= safeMaxIso {
              let targetCMTime = CMTimeMakeWithSeconds(idealShutterSec, preferredTimescale: 1_000_000)
              device.setExposureModeCustom(duration: targetCMTime, iso: Float(desiredIso), completionHandler: nil)
            } else if device.isExposureModeSupported(.continuousAutoExposure) {
              device.exposureMode = .continuousAutoExposure
            }
          }
        }
      }
      device.unlockForConfiguration()
    } catch {
      needsSoftwarePacing = true
    }
    return needsSoftwarePacing
  }

  @objc func startVideoRecording(_ call: CAPPluginCall) {
    let rawFps = call.getInt("fps") ?? Int(call.getDouble("fps") ?? 24)
    let fps = trouvailleSnapCadenceFps(Double(rawFps))
    let withAudio = call.getBool("withAudio") ?? true
    let aspect = call.getString("aspect")
    let mirrored = call.getBool("mirrored") ?? false
    let residualZoom = call.getDouble("residualZoom").map { CGFloat(max(1.0, $0)) }
    let autoMotion180 = call.getBool("autoMotion180") ?? videoModeAutoMotion180
    let codec = (call.getString("codec") ?? "hevc10").lowercased()
    let highRes = call.getBool("highResExport") ?? highResExportEnabled
    let bakeFilmLook = call.getBool("bakeFilmLook") ?? false
    let appleLog = call.getBool("appleLog") ?? videoModeAppleLog

    if withAudio {
      let audioStatus = AVCaptureDevice.authorizationStatus(for: .audio)
      if audioStatus == .notDetermined {
        AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
          self?.sessionQueue.async {
            self?.beginVideoRecordingOnSessionQueue(
              fps: fps,
              withAudio: granted,
              aspect: aspect,
              mirrored: mirrored,
              residualZoom: residualZoom,
              autoMotion180: autoMotion180,
              codec: codec,
              highRes: highRes,
              bakeFilmLook: bakeFilmLook,
              appleLog: appleLog,
              call: call
            )
          }
        }
        return
      }
      let canRecordAudio = (audioStatus == .authorized)
      sessionQueue.async { [weak self] in
        self?.beginVideoRecordingOnSessionQueue(
          fps: fps,
          withAudio: canRecordAudio,
          aspect: aspect,
          mirrored: mirrored,
          residualZoom: residualZoom,
          autoMotion180: autoMotion180,
          codec: codec,
          highRes: highRes,
          bakeFilmLook: bakeFilmLook,
          appleLog: appleLog,
          call: call
        )
      }
    } else {
      sessionQueue.async { [weak self] in
        self?.beginVideoRecordingOnSessionQueue(
          fps: fps,
          withAudio: false,
          aspect: aspect,
          mirrored: mirrored,
          residualZoom: residualZoom,
          autoMotion180: autoMotion180,
          codec: codec,
          highRes: highRes,
          bakeFilmLook: bakeFilmLook,
          appleLog: appleLog,
          call: call
        )
      }
    }
  }

  private func beginVideoRecordingOnSessionQueue(
    fps: Int,
    withAudio: Bool,
    aspect: String?,
    mirrored: Bool,
    residualZoom: CGFloat?,
    autoMotion180: Bool,
    codec: String,
    highRes: Bool,
    bakeFilmLook: Bool,
    appleLog: Bool,
    call: CAPPluginCall
  ) {
    guard let session = captureSession, session.isRunning, let device = currentDevice else {
      call.reject("CAMERA_UNAVAILABLE")
      return
    }

    recordingStateLock.lock()
    let alreadyRecording = isRecordingActive
    recordingStateLock.unlock()
    if alreadyRecording {
      call.reject("ALREADY_RECORDING")
      return
    }

    // Ensure audio & stabilization are ready (zero session mutation if prepareVideoMode was already called!).
    var actualHasAudio = videoModeAudioReady && withAudio
    if !videoModePrepared || (withAudio && !videoModeAudioReady) || (appleLog != videoModeAppleLog) {
      actualHasAudio = applyPreparedVideoModeOnSessionQueue(withAudio: withAudio, fps: fps, autoMotion180: autoMotion180, appleLog: appleLog)
    }
    let effectiveAppleLog = appleLog && lockedAppleLogActive()
    let effectiveBakeFilmLook = effectiveAppleLog ? false : bakeFilmLook
    let needsSoftwarePacing = configureVideoCadenceAndAutoMotion(device: device, fps: fps, autoMotion180: autoMotion180)
    if device.whiteBalanceMode == .continuousAutoWhiteBalance && device.isWhiteBalanceModeSupported(.locked) {
      do {
        try device.lockForConfiguration()
        device.whiteBalanceMode = .locked
        device.unlockForConfiguration()
        recordingLockedWhiteBalance = true
      } catch {
        // Keep current white balance mode if lock fails.
      }
    }

    let sensorDims = CMVideoFormatDescriptionGetDimensions(device.activeFormat.formatDescription)
    let sensorPortraitW = min(Int(sensorDims.width), Int(sensorDims.height))
    let sensorPortraitH = max(Int(sensorDims.width), Int(sensorDims.height))
    let dims = targetVideoDimensions(
      for: aspect,
      sourceWidth: sensorPortraitW > 0 ? sensorPortraitW : 1080,
      sourceHeight: sensorPortraitH > 0 ? sensorPortraitH : 1440,
      highRes: highRes
    )
    let targetW = max(2, (dims.width / 2) * 2)
    let targetH = max(2, (dims.height / 2) * 2)
    let captureRotation = currentCaptureRotationDegrees()

    previewLock.lock()
    let appliedResidualZoom = residualZoom ?? previewZoom
    previewLock.unlock()

    let outputURL: URL
    do {
      let dir = try trouvailleDocumentsSubdir("videos")
      outputURL = dir.appendingPathComponent("\(UUID().uuidString.lowercased()).mov")
      if FileManager.default.fileExists(atPath: outputURL.path) {
        try? FileManager.default.removeItem(at: outputURL)
      }
    } catch {
      restoreCameraAfterVideoRecordingOnSessionQueue()
      call.reject("STORAGE_UNAVAILABLE")
      return
    }

    let writer: AVAssetWriter
    do {
      writer = try AVAssetWriter(outputURL: outputURL, fileType: .mov)
      writer.shouldOptimizeForNetworkUse = false
      // Fragmented QuickTime: a crash/kill keeps everything up to the last fragment playable.
      writer.movieFragmentInterval = CMTime(seconds: 2, preferredTimescale: 600)
    } catch {
      restoreCameraAfterVideoRecordingOnSessionQueue()
      call.reject(error.localizedDescription, "WRITER_INIT_FAILED")
      return
    }

    let bitrate = trouvailleRecommendedVideoBitrate(width: targetW, height: targetH, fps: fps)
    let wantHevc10 = (codec != "h264")
    var chosenCodec = "h264"
    var usesHalfFloat = false
    var vInput: AVAssetWriterInput?

    if wantHevc10 {
      let recommendedColorProps = videoOutput?.recommendedVideoSettingsForAssetWriter(writingTo: .mov)?[AVVideoColorPropertiesKey] as? [String: Any]
      let hevcColorProps: [String: Any] = effectiveAppleLog
        ? (recommendedColorProps ?? [
            AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_2020,
            AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
            AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_2020,
          ])
        : [
            AVVideoColorPrimariesKey: AVVideoColorPrimaries_P3_D65,
            AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
            AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
          ]
      let hevcSettings: [String: Any] = [
        AVVideoCodecKey: AVVideoCodecType.hevc,
        AVVideoWidthKey: targetW,
        AVVideoHeightKey: targetH,
        AVVideoCompressionPropertiesKey: [
          AVVideoAverageBitRateKey: bitrate,
          AVVideoProfileLevelKey: kVTProfileLevel_HEVC_Main10_AutoLevel as String,
          AVVideoMaxKeyFrameIntervalKey: fps,
        ],
        AVVideoColorPropertiesKey: hevcColorProps,
      ]
      let candidate = AVAssetWriterInput(mediaType: .video, outputSettings: hevcSettings)
      candidate.expectsMediaDataInRealTime = true
      candidate.transform = trouvailleVideoRotationTransform(degrees: captureRotation)
      if writer.canAdd(candidate) {
        writer.add(candidate)
        vInput = candidate
        chosenCodec = "hevc10"
        usesHalfFloat = true
      }
    }

    if vInput == nil {
      let h264Settings: [String: Any] = [
        AVVideoCodecKey: AVVideoCodecType.h264,
        AVVideoWidthKey: targetW,
        AVVideoHeightKey: targetH,
        AVVideoCompressionPropertiesKey: [
          AVVideoAverageBitRateKey: bitrate,
          AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
          AVVideoMaxKeyFrameIntervalKey: fps,
        ],
        AVVideoColorPropertiesKey: [
          AVVideoColorPrimariesKey: AVVideoColorPrimaries_P3_D65,
          AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
          AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
        ],
      ]
      let candidate = AVAssetWriterInput(mediaType: .video, outputSettings: h264Settings)
      candidate.expectsMediaDataInRealTime = true
      candidate.transform = trouvailleVideoRotationTransform(degrees: captureRotation)
      guard writer.canAdd(candidate) else {
        restoreCameraAfterVideoRecordingOnSessionQueue()
        call.reject("VIDEO_WRITER_UNSUPPORTED")
        return
      }
      writer.add(candidate)
      vInput = candidate
      chosenCodec = "h264"
      usesHalfFloat = false
    }

    guard let finalVideoInput = vInput else {
      restoreCameraAfterVideoRecordingOnSessionQueue()
      call.reject("VIDEO_WRITER_UNSUPPORTED")
      return
    }

    let pixelFormat: OSType = usesHalfFloat ? kCVPixelFormatType_64RGBAHalf : kCVPixelFormatType_32BGRA
    let pixelAttrs: [String: Any] = [
      kCVPixelBufferPixelFormatTypeKey as String: pixelFormat,
      kCVPixelBufferWidthKey as String: targetW,
      kCVPixelBufferHeightKey as String: targetH,
      kCVPixelBufferMetalCompatibilityKey as String: true,
    ]
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(
      assetWriterInput: finalVideoInput,
      sourcePixelBufferAttributes: pixelAttrs
    )

    var aInput: AVAssetWriterInput?
    if actualHasAudio {
      let audioSettings: [String: Any] = [
        AVFormatIDKey: kAudioFormatMPEG4AAC,
        AVNumberOfChannelsKey: 2,
        AVSampleRateKey: 48_000,
        AVEncoderBitRateKey: 192_000,
      ]
      let candidateAudio = AVAssetWriterInput(mediaType: .audio, outputSettings: audioSettings)
      candidateAudio.expectsMediaDataInRealTime = true
      if writer.canAdd(candidateAudio) {
        writer.add(candidateAudio)
        aInput = candidateAudio
      } else {
        actualHasAudio = false
      }
    }

    guard writer.startWriting() else {
      restoreCameraAfterVideoRecordingOnSessionQueue()
      call.reject(writer.error?.localizedDescription ?? "WRITER_START_FAILED")
      return
    }

    posterLock.lock()
    recordingPosterDataUrl = nil
    recordingPosterPending = false
    posterLock.unlock()

    writerQueue.sync {
      self.assetWriter = writer
      self.videoWriterInput = finalVideoInput
      self.videoWriterAdaptor = adaptor
      self.audioWriterInput = aInput
      self.recordingOutputURL = outputURL
      self.recordingTargetWidth = targetW
      self.recordingTargetHeight = targetH
      self.recordingTargetFps = fps
      self.recordingMirrored = mirrored
      self.recordingResidualZoom = max(1.0, appliedResidualZoom)
      self.recordingRotationDegrees = captureRotation
      self.recordingCodec = chosenCodec
      self.recordingUsesHalfFloatBuffer = usesHalfFloat
      self.recordingBakeFilmLook = effectiveBakeFilmLook
      self.recordingAppleLog = effectiveAppleLog
      self.recordingHasAudio = actualHasAudio
      self.recordingNeedsSoftwarePacing = needsSoftwarePacing
      self.recordingSessionStarted = false
      self.recordingStartPTS = .invalid
      self.recordingPauseOffset = .zero
      self.recordingLastRawVideoPTS = .invalid
      self.recordingLastAdjustedVideoPTS = .invalid
      self.recordingLastAdjustedAudioPTS = .invalid
      self.recordingNeedsPauseAdjust = false
      self.recordingWrittenFrames = 0
    }

    recordingStateLock.lock()
    videoFrameWriteInFlight = false
    isRecordingPaused = false
    pendingVideoSnapshotCompletion = nil
    isRecordingActive = true
    recordingStateLock.unlock()

    call.resolve(["started": true])
  }

  @objc func setRecordingPaused(_ call: CAPPluginCall) {
    let paused = call.getBool("paused") ?? false
    previewLock.lock()
    let mc = multiCamController
    previewLock.unlock()
    if let mc {
      let actual = mc.setRecordingPaused(paused)
      call.resolve(["paused": actual])
      return
    }
    recordingStateLock.lock()
    let active = isRecordingActive
    let wasPaused = isRecordingPaused
    if active {
      isRecordingPaused = paused
    }
    recordingStateLock.unlock()
    guard active else {
      call.reject("NOT_RECORDING")
      return
    }
    if wasPaused && !paused {
      writerQueue.async { [weak self] in
        self?.recordingNeedsPauseAdjust = true
      }
    }
    call.resolve(["paused": paused])
  }

  @objc func captureVideoSnapshot(_ call: CAPPluginCall) {
    previewLock.lock()
    let mc = multiCamController
    previewLock.unlock()
    if let mc {
      mc.captureSnapshot { result in
        switch result {
        case .success(let payload):
          call.resolve(payload)
        case .failure(let error):
          call.reject(error.localizedDescription)
        }
      }
      return
    }
    recordingStateLock.lock()
    let active = isRecordingActive
    let busy = (pendingVideoSnapshotCompletion != nil)
    if active && !busy {
      pendingVideoSnapshotCompletion = { result in
        switch result {
        case .success(let payload):
          call.resolve(payload)
        case .failure(let error):
          call.reject(error.localizedDescription)
        }
      }
    }
    recordingStateLock.unlock()
    guard active else {
      call.reject("NOT_RECORDING")
      return
    }
    if busy {
      call.reject("SNAPSHOT_BUSY")
    }
  }

  @objc func stopVideoRecording(_ call: CAPPluginCall) {
    sessionQueue.async { [weak self] in
      guard let self else {
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      self.recordingStateLock.lock()
      let wasRecording = self.isRecordingActive
      self.isRecordingActive = false
      self.isRecordingPaused = false
      let staleSnap = self.pendingVideoSnapshotCompletion
      self.pendingVideoSnapshotCompletion = nil
      self.recordingStateLock.unlock()
      staleSnap?(.failure(NSError(domain: "Trouvaille", code: -1, userInfo: [NSLocalizedDescriptionKey: "RECORDING_STOPPED"])))

      guard wasRecording else {
        call.reject("NOT_RECORDING")
        return
      }

      self.restoreCameraAfterVideoRecordingOnSessionQueue()

      self.writerQueue.async { [weak self] in
        guard let self else {
          call.reject("CAMERA_UNAVAILABLE")
          return
        }
        guard let writer = self.assetWriter,
              let vInput = self.videoWriterInput,
              let outputURL = self.recordingOutputURL else {
          call.reject("NOT_RECORDING")
          return
        }

        let aInput = self.audioWriterInput
        let isLandscape = (self.recordingRotationDegrees == 90 || self.recordingRotationDegrees == 270)
        let width = isLandscape ? self.recordingTargetHeight : self.recordingTargetWidth
        let height = isLandscape ? self.recordingTargetWidth : self.recordingTargetHeight
        let fps = self.recordingTargetFps
        let hasAudio = self.recordingHasAudio
        let codec = self.recordingCodec
        let sessionStarted = self.recordingSessionStarted

        self.assetWriter = nil
        self.videoWriterInput = nil
        self.videoWriterAdaptor = nil
        self.audioWriterInput = nil
        self.recordingOutputURL = nil
        self.recordingSessionStarted = false
        self.recordingStartPTS = .invalid
        self.recordingPauseOffset = .zero
        self.recordingLastRawVideoPTS = .invalid
        self.recordingLastAdjustedVideoPTS = .invalid
        self.recordingLastAdjustedAudioPTS = .invalid
        self.recordingNeedsPauseAdjust = false
        self.recordingWrittenFrames = 0

        if !sessionStarted {
          writer.cancelWriting()
          try? FileManager.default.removeItem(at: outputURL)
          call.reject("NO_FRAMES_RECORDED")
          return
        }

        vInput.markAsFinished()
        aInput?.markAsFinished()

        writer.finishWriting { [weak self] in
          guard let self else { return }
          if writer.status != .completed {
            try? FileManager.default.removeItem(at: outputURL)
            call.reject(writer.error?.localizedDescription ?? "VIDEO_WRITE_FAILED")
            return
          }

          self.processingQueue.async { [weak self] in
            guard let self else { return }
            let asset = AVURLAsset(url: outputURL)
            let rawDuration = CMTimeGetSeconds(asset.duration)
            let durationSec = rawDuration.isFinite && rawDuration > 0 ? rawDuration : 0.0
            self.posterLock.lock()
            let capturedPoster = self.recordingPosterDataUrl
            self.recordingPosterDataUrl = nil
            self.recordingPosterPending = false
            self.posterLock.unlock()
            let posterDataUrl = capturedPoster ?? self.generateVideoPosterDataUrl(for: outputURL) ?? ""
            let webPath = self.bridge?.portablePath(fromLocalURL: outputURL)?.absoluteString ?? outputURL.absoluteString
            call.resolve([
              "filePath": outputURL.path,
              "webPath": webPath,
              "posterDataUrl": posterDataUrl,
              "durationSec": durationSec,
              "width": width,
              "height": height,
              "fps": fps,
              "hasAudio": hasAudio,
              "codec": codec,
            ])
          }
        }
      }
    }
  }

  private func abortActiveVideoRecordingOnSessionQueue() {
    recordingStateLock.lock()
    let wasRecording = isRecordingActive
    isRecordingActive = false
    isRecordingPaused = false
    videoFrameWriteInFlight = false
    let staleSnap = pendingVideoSnapshotCompletion
    pendingVideoSnapshotCompletion = nil
    recordingStateLock.unlock()
    staleSnap?(.failure(NSError(domain: "Trouvaille", code: -1, userInfo: [NSLocalizedDescriptionKey: "RECORDING_STOPPED"])))

    guard wasRecording else { return }
    restoreCameraAfterVideoRecordingOnSessionQueue()

    writerQueue.async { [weak self] in
      guard let self else { return }
      self.assetWriter?.cancelWriting()
      if let url = self.recordingOutputURL {
        try? FileManager.default.removeItem(at: url)
      }
      self.assetWriter = nil
      self.videoWriterInput = nil
      self.videoWriterAdaptor = nil
      self.audioWriterInput = nil
      self.recordingOutputURL = nil
      self.recordingSessionStarted = false
      self.recordingStartPTS = .invalid
      self.recordingPauseOffset = .zero
      self.recordingLastRawVideoPTS = .invalid
      self.recordingLastAdjustedVideoPTS = .invalid
      self.recordingLastAdjustedAudioPTS = .invalid
      self.recordingNeedsPauseAdjust = false
      self.recordingWrittenFrames = 0
    }
  }

  private func restoreRecordingWhiteBalanceOnSessionQueue() {
    guard recordingLockedWhiteBalance else { return }
    recordingLockedWhiteBalance = false
    guard let device = currentDevice, device.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) else { return }
    do {
      try device.lockForConfiguration()
      device.whiteBalanceMode = .continuousAutoWhiteBalance
      device.unlockForConfiguration()
    } catch {
      // Best-effort AWB restore after recording.
    }
  }

  private func restoreCameraAfterVideoRecordingOnSessionQueue() {
    restoreRecordingWhiteBalanceOnSessionQueue()
    // If Video Mode remains prepared, keep audio & stabilization hot so the next clip starts with 0ms lag!
    if videoModePrepared {
      return
    }
    teardownPreparedVideoModeOnSessionQueue()
  }

  private func renderVideoFrameOnWriterQueue(
    _ pixelBuffer: CVPixelBuffer,
    to outputBuffer: CVPixelBuffer,
    dstPixelFmt: MTLPixelFormat
  ) -> Bool {
    let targetW = CGFloat(recordingTargetWidth)
    let targetH = CGFloat(recordingTargetHeight)
    let targetBounds = CGRect(x: 0, y: 0, width: targetW, height: targetH)
    var renderedWithMetal = false

    if recordingBakeFilmLook,
       let pipeline = recordingMetalPipeline,
       let dstWrap = pipeline.makeZeroCopyTexture(from: outputBuffer, pixelFormat: dstPixelFmt),
       let cb = pipeline.commandQueue.makeCommandBuffer() {
      previewLock.lock()
      let lutTex = previewLutTexture
      let lutSize = previewLutSize
      let vig = previewVignette
      let hal = previewHalation
      let blm = previewBloom
      let grn = previewGrain
      let soften = previewPreGrainSoften
      let organicClarity = previewOrganicClarity
      let weave = previewGateWeave
      let flicker = previewShutterFlicker
      let ccd = previewCcdMode
      let wideCol = previewWideColor
      let tonePad = previewTonePad
      previewLock.unlock()

      let frameNum = Float(recordingWrittenFrames % 4096)
      let weaveX: Float = weave ? ((sin(frameNum * 0.73) * 0.0018 + cos(frameNum * 1.91) * 0.0010)) : 0.0
      let weaveY: Float = weave ? ((cos(frameNum * 0.61) * 0.0018 + sin(frameNum * 1.47) * 0.0010)) : 0.0
      let flickerEv: Float = flicker ? ((sin(frameNum * 2.37) * 0.6 + cos(frameNum * 5.13) * 0.4) * 0.022) : 0.0
      let srcW = Float(CVPixelBufferGetWidth(pixelBuffer))
      let srcH = Float(CVPixelBufferGetHeight(pixelBuffer))
      let shortEdge = max(1.0, min(Float(targetW), Float(targetH)))
      var bakedSmartLight = smartLightAnalyzer.currentUniform()
      bakedSmartLight.w = (lutTex != nil) ? Float(organicClarity) : 0.0
      let uniforms = TrouvailleFilmUniforms(
        srcSize: SIMD2<Float>(srcW, srcH),
        dstSize: SIMD2<Float>(Float(targetW), Float(targetH)),
        cropTransform: TrouvailleMetalFilmPipeline.computeAspectFillCropTransform(
          srcW: srcW, srcH: srcH, dstW: Float(targetW), dstH: Float(targetH), residualZoom: Float(recordingResidualZoom)
        ),
        effectsA: SIMD4<Float>(Float(vig), Float(hal), Float(blm), Float(grn)),
        effectsB: SIMD4<Float>(Float(soften), 0.0, 0.18, flickerEv),
        motionAndFlags: SIMD4<Float>(weaveX, weaveY, recordingMirrored ? 1.0 : 0.0, lutTex != nil ? 1.0 : 0.0),
        extra: SIMD4<Float>(frameNum, Float(lutSize), max(1.2, (shortEdge / 1080.0) * 3.2), ccd ? 1.0 : 0.0),
        smartLight: bakedSmartLight,
        finishB: SIMD4<Float>(0.0, 1.0, 0.0, wideCol ? 1.0 : 0.0),
        tonePad: tonePad
      )
      let recSrcPixelFormat: MTLPixelFormat =
        CVPixelBufferGetPixelFormatType(pixelBuffer) == kCVPixelFormatType_64RGBAHalf ? .rgba16Float : .bgra8Unorm
      if pipeline.encode(
        sourcePixelBuffer: pixelBuffer,
        destinationTexture: dstWrap.texture,
        lutTexture: lutTex,
        uniforms: uniforms,
        commandBuffer: cb,
        sourcePixelFormat: recSrcPixelFormat
      ) {
        let keepDst = dstWrap.cvTexture
        cb.addCompletedHandler { _ in _ = keepDst }
        cb.commit()
        cb.waitUntilCompleted()
        trouvailleAttachDisplayP3ColorMetadata(to: outputBuffer)
        renderedWithMetal = true
      }
    }

    if !renderedWithMetal {
      var img = recordingAppleLog
        ? CIImage(cvPixelBuffer: pixelBuffer, options: [.colorSpace: NSNull()])
        : CIImage(cvPixelBuffer: pixelBuffer)
      let iw = img.extent.width
      let ih = img.extent.height
      guard iw > 1, ih > 1 else { return false }
      if img.extent.origin != .zero {
        img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
      }
      // Apply aspect-fill + residualZoom crop cleanly.
      let s = max(targetW / iw, targetH / ih) * max(1.0, recordingResidualZoom)
      let tx = (targetW - iw * s) * 0.5
      let ty = (targetH - ih * s) * 0.5
      img = img
        .transformed(by: CGAffineTransform(scaleX: s, y: s).concatenating(CGAffineTransform(translationX: tx, y: ty)))
        .cropped(to: targetBounds)

      if recordingMirrored {
        img = img.transformed(by: CGAffineTransform(scaleX: -1, y: 1).translatedBy(x: -targetW, y: 0))
      }

      if recordingAppleLog {
        ciContext.render(img, to: outputBuffer, bounds: targetBounds, colorSpace: nil)
        CVBufferSetAttachment(outputBuffer, kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_2020, .shouldPropagate)
        CVBufferSetAttachment(outputBuffer, kCVImageBufferYCbCrMatrixKey, kCVImageBufferYCbCrMatrix_ITU_R_2020, .shouldPropagate)
        if #available(iOS 17.2, *) {
          CVBufferSetAttachment(outputBuffer, kCVImageBufferLogTransferFunctionKey, kCVImageBufferLogTransferFunction_AppleLog, .shouldPropagate)
        }
      } else {
        let p3Space = CGColorSpace(name: CGColorSpace.displayP3)
          ?? CGColorSpace(name: CGColorSpace.sRGB)
          ?? CGColorSpaceCreateDeviceRGB()
        ciContext.render(img, to: outputBuffer, bounds: targetBounds, colorSpace: p3Space)
      }
    }
    return true
  }

  private func captureVideoSnapshotOnWriterQueue(
    _ pixelBuffer: CVPixelBuffer,
    completion: @escaping (Result<[String: Any], Error>) -> Void
  ) {
    let targetW = max(2, recordingTargetWidth)
    let targetH = max(2, recordingTargetHeight)
    let rot = recordingRotationDegrees
    var snapBufOut: CVPixelBuffer?
    let attrs: [String: Any] = [
      kCVPixelBufferMetalCompatibilityKey as String: true,
      kCVPixelBufferIOSurfacePropertiesKey as String: [:],
    ]
    guard CVPixelBufferCreate(
      kCFAllocatorDefault,
      targetW,
      targetH,
      kCVPixelFormatType_32BGRA,
      attrs as CFDictionary,
      &snapBufOut
    ) == kCVReturnSuccess, let snapBuf = snapBufOut else {
      completion(.failure(NSError(domain: "Trouvaille", code: -1, userInfo: [NSLocalizedDescriptionKey: "SNAPSHOT_BUFFER_FAILED"])))
      return
    }
    guard renderVideoFrameOnWriterQueue(pixelBuffer, to: snapBuf, dstPixelFmt: .bgra8Unorm) else {
      completion(.failure(NSError(domain: "Trouvaille", code: -1, userInfo: [NSLocalizedDescriptionKey: "SNAPSHOT_RENDER_FAILED"])))
      return
    }
    processingQueue.async { [weak self] in
      guard let self else {
        completion(.failure(NSError(domain: "Trouvaille", code: -1, userInfo: [NSLocalizedDescriptionKey: "CAMERA_UNAVAILABLE"])))
        return
      }
      do {
        let payload = try trouvailleWriteVideoSnapshot(from: snapBuf, rotationDegrees: rot, ciContext: self.ciContext)
        completion(.success(payload))
      } catch {
        completion(.failure(error))
      }
    }
  }

  private func appendVideoPixelBufferOnWriterQueue(_ pixelBuffer: CVPixelBuffer, pts: CMTime) {
    guard let writer = assetWriter,
          let vInput = videoWriterInput,
          let adaptor = videoWriterAdaptor,
          writer.status == .writing else { return }

    if recordingNeedsPauseAdjust {
      if recordingLastRawVideoPTS.isValid {
        let frameStep = CMTime(value: 1, timescale: CMTimeScale(max(1, recordingTargetFps)))
        let rawGap = CMTimeSubtract(pts, recordingLastRawVideoPTS)
        let gap = CMTimeSubtract(rawGap, frameStep)
        if CMTimeCompare(gap, .zero) > 0 {
          recordingPauseOffset = CMTimeAdd(recordingPauseOffset, gap)
        }
      }
      recordingNeedsPauseAdjust = false
    }

    let adjustedPTS = CMTimeSubtract(pts, recordingPauseOffset)
    guard adjustedPTS.isValid else { return }

    if !recordingSessionStarted {
      writer.startSession(atSourceTime: adjustedPTS)
      recordingSessionStarted = true
      recordingStartPTS = adjustedPTS
      recordingWrittenFrames = 0
    } else {
      if recordingLastAdjustedVideoPTS.isValid && CMTimeCompare(adjustedPTS, recordingLastAdjustedVideoPTS) <= 0 {
        return
      }
      if recordingNeedsSoftwarePacing && recordingWrittenFrames > 0 {
        let targetDelta = CMTime(value: recordingWrittenFrames, timescale: CMTimeScale(recordingTargetFps))
        let nextTargetPTS = CMTimeAdd(recordingStartPTS, targetDelta)
        let diff = CMTimeGetSeconds(CMTimeSubtract(adjustedPTS, nextTargetPTS))
        if diff < -0.004 {
          return
        }
      }
    }

    guard vInput.isReadyForMoreMediaData, let pool = adaptor.pixelBufferPool else { return }

    autoreleasepool {
      var dstBuffer: CVPixelBuffer?
      let status = CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &dstBuffer)
      guard status == kCVReturnSuccess, let outputBuffer = dstBuffer else { return }

      let dstPixelFmt: MTLPixelFormat = recordingUsesHalfFloatBuffer ? .rgba16Float : .bgra8Unorm
      guard renderVideoFrameOnWriterQueue(pixelBuffer, to: outputBuffer, dstPixelFmt: dstPixelFmt) else { return }

      // Generate Frame-0 poster asynchronously OFF writerQueue so video writing never stalls.
      posterLock.lock()
      let shouldGeneratePoster = (recordingPosterDataUrl == nil && !recordingPosterPending)
      if shouldGeneratePoster { recordingPosterPending = true }
      posterLock.unlock()

      if shouldGeneratePoster {
        let rot = recordingRotationDegrees
        let posterCI = CIImage(cvPixelBuffer: outputBuffer)
        processingQueue.async { [weak self] in
          guard let self else { return }
          var pImg = posterCI
          if rot != 0 {
            pImg = pImg.transformed(by: CGAffineTransform(rotationAngle: CGFloat(rot) * .pi / 180.0))
          }
          let dataUrl = self.encodePosterDataUrl(from: pImg)
          self.posterLock.lock()
          if self.recordingPosterDataUrl == nil {
            self.recordingPosterDataUrl = dataUrl
          }
          self.recordingPosterPending = false
          self.posterLock.unlock()
        }
      }

      if adaptor.append(outputBuffer, withPresentationTime: adjustedPTS) {
        recordingWrittenFrames += 1
        recordingLastRawVideoPTS = pts
        recordingLastAdjustedVideoPTS = adjustedPTS
      }
    }
  }

  private func appendAudioSampleBufferOnWriterQueue(_ sampleBuffer: CMSampleBuffer) {
    guard recordingSessionStarted,
          !recordingNeedsPauseAdjust,
          let writer = assetWriter,
          let aInput = audioWriterInput,
          writer.status == .writing,
          aInput.isReadyForMoreMediaData else { return }
    let rawPTS = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
    let adjPTS = CMTimeSubtract(rawPTS, recordingPauseOffset)
    guard recordingStartPTS.isValid,
          adjPTS.isValid,
          CMTimeCompare(adjPTS, recordingStartPTS) >= 0,
          (!recordingLastAdjustedAudioPTS.isValid || CMTimeCompare(adjPTS, recordingLastAdjustedAudioPTS) > 0),
          let adjustedBuffer = trouvailleOffsetSampleBuffer(sampleBuffer, by: recordingPauseOffset) else { return }
    if aInput.append(adjustedBuffer) {
      recordingLastAdjustedAudioPTS = adjPTS
    }
  }

  private func targetVideoDimensions(
    for aspect: String?,
    sourceWidth: Int,
    sourceHeight: Int,
    highRes: Bool
  ) -> (width: Int, height: Int) {
    let scale = highRes ? 2 : 1
    let clean = aspect?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

    // Fix "full" aspect: preserve source sensor aspect (3:4 -> 1080x1440, 4K -> 2160x2880) instead of cropping 9:16!
    if clean == nil || clean == "" || clean == "full" {
      let srcRatio = Double(max(1, sourceWidth)) / Double(max(1, sourceHeight))
      let baseW = highRes ? 2160 : 1080
      let h = max(2, Int((Double(baseW) / srcRatio / 2.0).rounded()) * 2)
      return (baseW, h)
    }

    switch clean {
    case "16:9":
      return (1920 * scale, 1080 * scale)
    case "2.39:1", "2.39":
      return (1920 * scale, 804 * scale)
    case "65:24":
      return (1920 * scale, 708 * scale)
    case "9:16":
      return (1080 * scale, 1920 * scale)
    case "4:5":
      return (1080 * scale, 1350 * scale)
    case "3:4":
      return (1080 * scale, 1440 * scale)
    case "1:1":
      return (1080 * scale, 1080 * scale)
    case "4:3":
      return (1440 * scale, 1080 * scale)
    case "3:2":
      return (1620 * scale, 1080 * scale)
    case "2:3":
      return (1080 * scale, 1620 * scale)
    default:
      if let clean, clean.contains(":") {
        let parts = clean.split(separator: ":").compactMap { Double($0) }
        if parts.count == 2, parts[0] > 0, parts[1] > 0 {
          let ratio = parts[0] / parts[1]
          if ratio >= 1.0 {
            let w = 1920 * scale
            let h = max(2, Int((Double(w) / ratio / 2.0).rounded()) * 2)
            return (w, h)
          } else {
            let w = 1080 * scale
            let h = max(2, min(1920 * scale, Int((Double(w) / ratio / 2.0).rounded()) * 2))
            return (w, h)
          }
        }
      }
      return (1080 * scale, 1440 * scale)
    }
  }

  private func encodePosterDataUrl(from image: CIImage) -> String? {
    var img = image
    if img.extent.origin != .zero {
      img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
    }
    let longest = max(img.extent.width, img.extent.height)
    if longest > 960 {
      let scale = 960.0 / longest
      img = img.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
      img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
    }
    let colorSpace = CGColorSpace(name: CGColorSpace.displayP3)
      ?? CGColorSpace(name: CGColorSpace.sRGB)
      ?? CGColorSpaceCreateDeviceRGB()
    guard let jpeg = ciContext.jpegRepresentation(
      of: img,
      colorSpace: colorSpace,
      options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.82]
    ) else { return nil }
    return "data:image/jpeg;base64,\(jpeg.base64EncodedString())"
  }

  private func generateVideoPosterDataUrl(for url: URL) -> String? {
    let asset = AVURLAsset(url: url)
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: 960, height: 960)
    let targetTime = CMTime(seconds: 0.05, preferredTimescale: 600)
    let cgImage = (try? generator.copyCGImage(at: targetTime, actualTime: nil))
      ?? (try? generator.copyCGImage(at: .zero, actualTime: nil))
    guard let cgImage else { return nil }
    let uiImage = UIImage(cgImage: cgImage)
    guard let jpeg = uiImage.jpegData(compressionQuality: 0.82) else { return nil }
    return "data:image/jpeg;base64,\(jpeg.base64EncodedString())"
  }

  // MARK: - Torch, Native Video Picker & Direct Video Save

  @objc func setTorch(_ call: CAPPluginCall) {
    let enabled = call.getBool("enabled") ?? false
    sessionQueue.async { [weak self] in
      guard let self, let device = self.currentDevice, device.hasTorch, device.isTorchAvailable else {
        call.resolve(["enabled": false])
        return
      }
      do {
        try device.lockForConfiguration()
        let desired: AVCaptureDevice.TorchMode = enabled ? .on : .off
        if device.isTorchModeSupported(desired) {
          device.torchMode = desired
        }
        let actual = (device.torchMode == .on)
        device.unlockForConfiguration()
        call.resolve(["enabled": actual])
      } catch {
        call.resolve(["enabled": false])
      }
    }
  }

  @objc func pickVideo(_ call: CAPPluginCall) {
    DispatchQueue.main.async { [weak self] in
      guard let self else {
        call.reject("UNAVAILABLE")
        return
      }
      if self.pendingVideoPickCall != nil {
        call.reject("PICKER_BUSY")
        return
      }
      guard let vc = self.bridge?.viewController else {
        call.reject("VIEW_CONTROLLER_UNAVAILABLE")
        return
      }

      var config = PHPickerConfiguration()
      config.filter = .videos
      config.selectionLimit = 1
      config.preferredAssetRepresentationMode = .current
      let picker = PHPickerViewController(configuration: config)
      picker.delegate = self
      picker.presentationController?.delegate = self
      self.pendingVideoPickCall = call
      vc.present(picker, animated: true)
    }
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    guard let call = pendingVideoPickCall else { return }
    pendingVideoPickCall = nil
    call.resolve(["cancelled": true])
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    guard let call = pendingVideoPickCall else { return }
    pendingVideoPickCall = nil

    guard let result = results.first else {
      call.resolve(["cancelled": true])
      return
    }
    let provider = result.itemProvider
    let movieTypeId = UTType.movie.identifier
    guard provider.hasItemConformingToTypeIdentifier(movieTypeId) else {
      call.reject("UNSUPPORTED_VIDEO")
      return
    }

    provider.loadFileRepresentation(forTypeIdentifier: movieTypeId) { [weak self] tempUrl, error in
      guard let self else { return }
      if let error {
        call.reject(error.localizedDescription, "LOAD_FAILED")
        return
      }
      guard let tempUrl else {
        call.reject("Could not load selected video.", "LOAD_FAILED")
        return
      }
      do {
        let ext = tempUrl.pathExtension.isEmpty ? "mov" : tempUrl.pathExtension
        let stagingUrl = FileManager.default.temporaryDirectory
          .appendingPathComponent("trouvaille-import-\(UUID().uuidString.lowercased()).\(ext)")
        if FileManager.default.fileExists(atPath: stagingUrl.path) {
          try? FileManager.default.removeItem(at: stagingUrl)
        }
        try FileManager.default.copyItem(at: tempUrl, to: stagingUrl)
        self.processingQueue.async {
          self.finalizePickedVideo(stagingUrl: stagingUrl, call: call)
        }
      } catch {
        call.reject(error.localizedDescription, "COPY_FAILED")
      }
    }
  }

  private func finalizePickedVideo(stagingUrl: URL, call: CAPPluginCall) {
    let destUrl: URL
    do {
      let dir = try trouvailleDocumentsSubdir("videos")
      destUrl = dir.appendingPathComponent("\(UUID().uuidString.lowercased()).mp4")
      if FileManager.default.fileExists(atPath: destUrl.path) {
        try? FileManager.default.removeItem(at: destUrl)
      }
    } catch {
      try? FileManager.default.removeItem(at: stagingUrl)
      call.reject("STORAGE_UNAVAILABLE")
      return
    }

    let asset = AVURLAsset(url: stagingUrl)
    let videoTrack = asset.tracks(withMediaType: .video).first
    var displayW = 1080
    var displayH = 1920
    var isCompatibleCodec = false
    if let vt = videoTrack {
      let transformed = vt.naturalSize.applying(vt.preferredTransform)
      displayW = max(2, Int(round(abs(transformed.width))))
      displayH = max(2, Int(round(abs(transformed.height))))
      if let rawDesc = vt.formatDescriptions.first {
        let cfDesc = rawDesc as AnyObject
        if CFGetTypeID(cfDesc) == CMFormatDescriptionGetTypeID() {
          let fmtDesc = cfDesc as! CMFormatDescription
          let subType = CMFormatDescriptionGetMediaSubType(fmtDesc)
          isCompatibleCodec = (subType == kCMVideoCodecType_H264 || subType == kCMVideoCodecType_HEVC)
        }
      }
    }

    let finishWithFinalURL: (URL) -> Void = { [weak self] finalUrl in
      guard let self else { return }
      let finalAsset = AVURLAsset(url: finalUrl)
      let rawDuration = CMTimeGetSeconds(finalAsset.duration)
      let durationSec = rawDuration.isFinite && rawDuration > 0 ? rawDuration : 0.0
      var width = displayW
      var height = displayH
      var fps = 24
      if let vt = finalAsset.tracks(withMediaType: .video).first {
        let transformed = vt.naturalSize.applying(vt.preferredTransform)
        width = max(2, Int(round(abs(transformed.width))))
        height = max(2, Int(round(abs(transformed.height))))
        if vt.nominalFrameRate > 0 {
          fps = trouvailleSnapCadenceFps(Double(vt.nominalFrameRate))
        }
      }
      let hasAudio = !finalAsset.tracks(withMediaType: .audio).isEmpty
      let posterDataUrl = self.generateVideoPosterDataUrl(for: finalUrl) ?? ""
      let webPath = self.bridge?.portablePath(fromLocalURL: finalUrl)?.absoluteString ?? finalUrl.absoluteString
      call.resolve([
        "cancelled": false,
        "filePath": finalUrl.path,
        "webPath": webPath,
        "posterDataUrl": posterDataUrl,
        "durationSec": durationSec,
        "width": width,
        "height": height,
        "fps": fps,
        "hasAudio": hasAudio,
      ])
    }

    let alreadyMp4Compatible = stagingUrl.pathExtension.lowercased() == "mp4" && isCompatibleCodec && max(displayW, displayH) <= 3840
    if alreadyMp4Compatible {
      do {
        try FileManager.default.moveItem(at: stagingUrl, to: destUrl)
        finishWithFinalURL(destUrl)
        return
      } catch {
        // Fall through to passthrough / transcode.
      }
    }

    if isCompatibleCodec,
       let passthrough = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetPassthrough) {
      passthrough.outputURL = destUrl
      passthrough.outputFileType = .mp4
      passthrough.shouldOptimizeForNetworkUse = true
      passthrough.exportAsynchronously { [weak self] in
        if passthrough.status == .completed {
          try? FileManager.default.removeItem(at: stagingUrl)
          guard self != nil else { return }
          finishWithFinalURL(destUrl)
        } else {
          try? FileManager.default.removeItem(at: destUrl)
          self?.transcodePickedVideoFallback(asset: asset, stagingUrl: stagingUrl, destUrl: destUrl, displayW: displayW, displayH: displayH, finish: finishWithFinalURL, call: call)
        }
      }
      return
    }

    transcodePickedVideoFallback(asset: asset, stagingUrl: stagingUrl, destUrl: destUrl, displayW: displayW, displayH: displayH, finish: finishWithFinalURL, call: call)
  }

  private func transcodePickedVideoFallback(
    asset: AVURLAsset,
    stagingUrl: URL,
    destUrl: URL,
    displayW: Int,
    displayH: Int,
    finish: @escaping (URL) -> Void,
    call: CAPPluginCall
  ) {
    let preset = max(displayW, displayH) > 1920 ? AVAssetExportPreset1920x1080 : AVAssetExportPresetHighestQuality
    guard let exporter = AVAssetExportSession(asset: asset, presetName: preset)
      ?? AVAssetExportSession(asset: asset, presetName: AVAssetExportPreset1920x1080)
      ?? AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetMediumQuality) else {
      try? FileManager.default.removeItem(at: stagingUrl)
      call.reject("EXPORT_SESSION_UNAVAILABLE")
      return
    }
    exporter.outputURL = destUrl
    exporter.outputFileType = .mp4
    exporter.shouldOptimizeForNetworkUse = true
    exporter.exportAsynchronously { [weak self] in
      try? FileManager.default.removeItem(at: stagingUrl)
      guard self != nil else { return }
      if exporter.status == .completed {
        finish(destUrl)
      } else {
        try? FileManager.default.removeItem(at: destUrl)
        call.reject(exporter.error?.localizedDescription ?? "VIDEO_TRANSCODE_FAILED")
      }
    }
  }

  @objc func saveVideoToLibrary(_ call: CAPPluginCall) {
    guard let rawPath = call.getString("filePath"),
          let fileURL = trouvailleResolveLocalFileURL(rawPath),
          FileManager.default.fileExists(atPath: fileURL.path) else {
      call.reject("Video file not found.", "INVALID_VIDEO")
      return
    }
    trouvailleSaveVideoFileToPhotos(fileURL) { saved, errorMessage in
      if saved {
        call.resolve(["saved": true])
      } else {
        call.reject(errorMessage ?? "Failed to save video to Photos", "SAVE_FAILED")
      }
    }
  }

  // MARK: - Keychain Quota Ledger Persistence

  private static let quotaKeychainService = "com.syntheticae.trouvaille.quota"

  @objc func getKeychainItem(_ call: CAPPluginCall) {
    guard let key = call.getString("key"), !key.isEmpty else {
      call.reject("Missing key")
      return
    }
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.quotaKeychainService,
      kSecAttrAccount as String: key,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecSuccess,
       let data = result as? Data,
       let str = String(data: data, encoding: .utf8) {
      call.resolve(["value": str])
    } else {
      call.resolve(["value": NSNull()])
    }
  }

  @objc func setKeychainItem(_ call: CAPPluginCall) {
    guard let key = call.getString("key"), !key.isEmpty else {
      call.reject("Missing key")
      return
    }
    let baseQuery: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.quotaKeychainService,
      kSecAttrAccount as String: key,
    ]
    let rawValue = call.getString("value") ?? ""
    if rawValue.isEmpty {
      SecItemDelete(baseQuery as CFDictionary)
      call.resolve(["saved": true])
      return
    }
    guard let data = rawValue.data(using: .utf8) else {
      call.resolve(["saved": false])
      return
    }
    let updateAttrs: [String: Any] = [
      kSecValueData as String: data,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    var status = SecItemUpdate(baseQuery as CFDictionary, updateAttrs as CFDictionary)
    if status == errSecItemNotFound {
      var addQuery = baseQuery
      addQuery[kSecValueData as String] = data
      addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
      status = SecItemAdd(addQuery as CFDictionary, nil)
    }
    call.resolve(["saved": status == errSecSuccess])
  }
}

// MARK: - Shared Native Video Utilities

func trouvailleDocumentsSubdir(_ name: String) throws -> URL {
  guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
    throw NSError(domain: "Trouvaille", code: -1, userInfo: [NSLocalizedDescriptionKey: "Documents directory unavailable"])
  }
  let dir = docs.appendingPathComponent(name, isDirectory: true)
  if !FileManager.default.fileExists(atPath: dir.path) {
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
  }
  return dir
}

func trouvailleOffsetSampleBuffer(_ sampleBuffer: CMSampleBuffer, by offset: CMTime) -> CMSampleBuffer? {
  if !offset.isValid || CMTimeCompare(offset, .zero) == 0 {
    return sampleBuffer
  }
  var count: CMItemCount = 0
  guard CMSampleBufferGetSampleTimingInfoArray(
    sampleBuffer,
    entryCount: 0,
    arrayToFill: nil,
    entriesNeededOut: &count
  ) == noErr, count > 0 else {
    return nil
  }
  let emptyTiming = CMSampleTimingInfo(
    duration: .invalid,
    presentationTimeStamp: .invalid,
    decodeTimeStamp: .invalid
  )
  var timingInfo = [CMSampleTimingInfo](repeating: emptyTiming, count: count)
  guard CMSampleBufferGetSampleTimingInfoArray(
    sampleBuffer,
    entryCount: count,
    arrayToFill: &timingInfo,
    entriesNeededOut: &count
  ) == noErr else {
    return nil
  }
  for i in 0..<count {
    if timingInfo[i].presentationTimeStamp.isValid {
      timingInfo[i].presentationTimeStamp = CMTimeSubtract(timingInfo[i].presentationTimeStamp, offset)
    }
    if timingInfo[i].decodeTimeStamp.isValid {
      timingInfo[i].decodeTimeStamp = CMTimeSubtract(timingInfo[i].decodeTimeStamp, offset)
    }
  }
  var outBuffer: CMSampleBuffer?
  let status = CMSampleBufferCreateCopyWithNewTiming(
    allocator: kCFAllocatorDefault,
    sampleBuffer: sampleBuffer,
    sampleTimingEntryCount: count,
    sampleTimingArray: &timingInfo,
    sampleBufferOut: &outBuffer
  )
  return status == noErr ? outBuffer : nil
}

func trouvailleWriteVideoSnapshot(
  from pixelBuffer: CVPixelBuffer,
  rotationDegrees: Int,
  ciContext: CIContext
) throws -> [String: Any] {
  var img = CIImage(cvPixelBuffer: pixelBuffer)
  if rotationDegrees != 0 {
    img = img.transformed(by: CGAffineTransform(rotationAngle: CGFloat(rotationDegrees) * .pi / 180.0))
  }
  if img.extent.origin != .zero {
    img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
  }
  let outW = max(1, Int(round(img.extent.width)))
  let outH = max(1, Int(round(img.extent.height)))
  let p3Space = CGColorSpace(name: CGColorSpace.displayP3)
    ?? CGColorSpace(name: CGColorSpace.sRGB)
    ?? CGColorSpaceCreateDeviceRGB()
  let jpegOpts: [CIImageRepresentationOption: Any] = [
    CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.92,
  ]
  guard let masterData = ciContext.jpegRepresentation(of: img, colorSpace: p3Space, options: jpegOpts) else {
    throw NSError(domain: "Trouvaille", code: -2, userInfo: [NSLocalizedDescriptionKey: "SNAPSHOT_ENCODE_FAILED"])
  }
  let dir = try trouvailleDocumentsSubdir("photos")
  let snapId = "snap-\(UUID().uuidString.lowercased().prefix(12))"
  let filename = "\(snapId)-master.jpg"
  let fileURL = dir.appendingPathComponent(filename)
  try masterData.write(to: fileURL, options: .atomic)

  let longEdge = max(img.extent.width, img.extent.height)
  let previewScale = longEdge > 960.0 ? (960.0 / longEdge) : 1.0
  let previewImg = previewScale < 0.999
    ? img.transformed(by: CGAffineTransform(scaleX: previewScale, y: previewScale))
    : img
  let previewOpts: [CIImageRepresentationOption: Any] = [
    CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.82,
  ]
  let previewData = ciContext.jpegRepresentation(of: previewImg, colorSpace: p3Space, options: previewOpts) ?? masterData
  return [
    "photoFileUri": fileURL.absoluteString,
    "photoWebPath": "trouvaille-cam://media/photos/\(filename)",
    "previewDataUrl": "data:image/jpeg;base64,\(previewData.base64EncodedString())",
    "width": outW,
    "height": outH,
  ]
}

private func trouvailleRebaseDocumentsURLIfStale(_ url: URL) -> URL {
  if FileManager.default.fileExists(atPath: url.path) {
    return url
  }
  guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
    return url
  }
  let comps = url.pathComponents
  for folder in ["videos", "pieces", "photos"] {
    if let idx = comps.lastIndex(of: folder), idx + 1 < comps.count {
      let name = comps[idx + 1]
      if !name.isEmpty, name != ".", name != ".." {
        let rebased = docs.appendingPathComponent(folder, isDirectory: true).appendingPathComponent(name)
        if FileManager.default.fileExists(atPath: rebased.path) {
          return rebased
        }
      }
    }
  }
  return url
}

func trouvailleResolveLocalFileURL(_ raw: String) -> URL? {
  let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
  guard !trimmed.isEmpty else { return nil }
  if trimmed.hasPrefix("trouvaille-cam://media/"),
     let parsed = URL(string: trimmed),
     let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
    let segs = parsed.pathComponents.filter { $0 != "/" }
    if segs.count == 2 {
      let folder = segs[0].lowercased()
      let name = (segs[1].removingPercentEncoding ?? segs[1])
      let safe = URL(fileURLWithPath: name).lastPathComponent
      if (folder == "videos" || folder == "pieces" || folder == "photos"), safe == name, !safe.isEmpty {
        return docs.appendingPathComponent(folder, isDirectory: true).appendingPathComponent(safe)
      }
    }
  }
  if let range = trimmed.range(of: "/_capacitor_file_") {
    let encodedPath = String(trimmed[range.upperBound...])
    let decoded = encodedPath.removingPercentEncoding ?? encodedPath
    return trouvailleRebaseDocumentsURLIfStale(URL(fileURLWithPath: decoded))
  }
  if trimmed.hasPrefix("file://"), let url = URL(string: trimmed) {
    return trouvailleRebaseDocumentsURLIfStale(url)
  }
  return trouvailleRebaseDocumentsURLIfStale(URL(fileURLWithPath: trimmed))
}

private func trouvailleSnapCadenceFps(_ rawFps: Double) -> Int {
  if rawFps <= 20.5 { return 18 }
  if rawFps <= 26.5 { return 24 }
  if rawFps <= 45.0 { return 30 }
  return 60
}

func trouvailleRecommendedVideoBitrate(width: Int, height: Int, fps: Int) -> Int {
  let longEdge = max(width, height)
  if longEdge >= 2160 {
    return 50_000_000 // 4K Pro
  }
  if fps >= 50 {
    return 35_000_000 // 1080p60
  }
  return 24_000_000 // 1080p 18/24/30
}

func trouvailleAttachDisplayP3ColorMetadata(to pixelBuffer: CVPixelBuffer) {
  CVBufferSetAttachment(
    pixelBuffer,
    kCVImageBufferColorPrimariesKey,
    kCVImageBufferColorPrimaries_P3_D65,
    .shouldPropagate
  )
  CVBufferSetAttachment(
    pixelBuffer,
    kCVImageBufferTransferFunctionKey,
    kCVImageBufferTransferFunction_ITU_R_709_2,
    .shouldPropagate
  )
  CVBufferSetAttachment(
    pixelBuffer,
    kCVImageBufferYCbCrMatrixKey,
    kCVImageBufferYCbCrMatrix_ITU_R_709_2,
    .shouldPropagate
  )
}

func trouvailleVideoRotationTransform(degrees: Int) -> CGAffineTransform {
  switch degrees {
  case 90:
    return CGAffineTransform(rotationAngle: -.pi / 2.0)
  case 180:
    return CGAffineTransform(rotationAngle: .pi)
  case 270:
    return CGAffineTransform(rotationAngle: .pi / 2.0)
  default:
    return .identity
  }
}

private func trouvailleJsDouble(_ obj: JSObject, _ key: String, default fallback: Double) -> Double {
  if let d = obj[key] as? Double { return d }
  if let i = obj[key] as? Int { return Double(i) }
  if let f = obj[key] as? Float { return Double(f) }
  if let n = obj[key] as? NSNumber { return n.doubleValue }
  return fallback
}

private func trouvailleJsBool(_ obj: JSObject, _ key: String, default fallback: Bool) -> Bool {
  if let b = obj[key] as? Bool { return b }
  if let n = obj[key] as? NSNumber { return n.boolValue }
  return fallback
}

private func trouvailleSaveVideoFileToPhotos(_ fileURL: URL, completion: @escaping (Bool, String?) -> Void) {
  let performSave = {
    PHPhotoLibrary.shared().performChanges({
      PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: fileURL)
    }) { success, error in
      completion(success, error?.localizedDescription)
    }
  }

  let handleStatus: (PHAuthorizationStatus) -> Void = { status in
    switch status {
    case .authorized, .limited:
      performSave()
    default:
      completion(false, "Photos library add permission was denied")
    }
  }

  if #available(iOS 14, *) {
    let current = PHPhotoLibrary.authorizationStatus(for: .addOnly)
    if current == .notDetermined {
      PHPhotoLibrary.requestAuthorization(for: .addOnly, handler: handleStatus)
    } else {
      handleStatus(current)
    }
  } else {
    let current = PHPhotoLibrary.authorizationStatus()
    if current == .notDetermined {
      PHPhotoLibrary.requestAuthorization(handleStatus)
    } else {
      handleStatus(current)
    }
  }
}

// MARK: - Deterministic & Single-Pass Native Metal 10-Bit HEVC Video Export Bridge

@objc(TrouvailleVideoExportPlugin)
class TrouvailleVideoExportPlugin: CAPPlugin, CAPBridgedPlugin {
  let identifier = "TrouvailleVideoExportPlugin"
  let jsName = "TrouvailleVideoExport"
  let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "beginExport", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "appendFrame", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "finishExport", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "cancelExport", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "exportGradedVideoNative", returnType: CAPPluginReturnPromise),
  ]

  private final class ExportJob {
    let id: String
    let width: Int
    let height: Int
    let fps: Int
    let outputName: String?
    let tempURL: URL
    let writer: AVAssetWriter
    let videoInput: AVAssetWriterInput
    let adaptor: AVAssetWriterInputPixelBufferAdaptor
    var frameCount: Int = 0
    var cancelled: Bool = false

    init(
      id: String,
      width: Int,
      height: Int,
      fps: Int,
      outputName: String?,
      tempURL: URL,
      writer: AVAssetWriter,
      videoInput: AVAssetWriterInput,
      adaptor: AVAssetWriterInputPixelBufferAdaptor
    ) {
      self.id = id
      self.width = width
      self.height = height
      self.fps = fps
      self.outputName = outputName
      self.tempURL = tempURL
      self.writer = writer
      self.videoInput = videoInput
      self.adaptor = adaptor
    }
  }

  private let exportQueue = DispatchQueue(label: "com.syntheticae.trouvaille.videoexport", qos: .userInitiated)
  private let jobsLock = NSLock()
  private var jobs: [String: ExportJob] = [:]

  private lazy var metalDevice: MTLDevice? = MTLCreateSystemDefaultDevice()
  private lazy var metalQueue: MTLCommandQueue? = metalDevice?.makeCommandQueue()
  private lazy var metalPipeline: TrouvailleMetalFilmPipeline? = {
    guard let dev = metalDevice, let q = metalQueue else { return nil }
    return TrouvailleMetalFilmPipeline(device: dev, commandQueue: q)
  }()
  private lazy var ciContext: CIContext = {
    let workingSpace = CGColorSpace(name: CGColorSpace.extendedLinearDisplayP3)
      ?? CGColorSpace(name: CGColorSpace.displayP3)
      ?? CGColorSpaceCreateDeviceRGB()
    let opts: [CIContextOption: Any] = [
      .workingColorSpace: workingSpace,
      .workingFormat: CIFormat.RGBAh,
      .cacheIntermediates: false,
    ]
    if let dev = metalDevice {
      return CIContext(mtlDevice: dev, options: opts)
    }
    var fallbackOpts = opts
    fallbackOpts[.useSoftwareRenderer] = false
    return CIContext(options: fallbackOpts)
  }()

  deinit {
    jobsLock.lock()
    let remaining = Array(jobs.values)
    jobs.removeAll()
    jobsLock.unlock()
    for job in remaining {
      job.cancelled = true
      job.writer.cancelWriting()
      try? FileManager.default.removeItem(at: job.tempURL)
    }
  }

  // MARK: - Single-Pass Native Metal 10-Bit HEVC Export (AVAssetReader -> Metal -> AVAssetWriter)

  @objc func exportGradedVideoNative(_ call: CAPPluginCall) {
    guard let rawPath = call.getString("sourceFilePath"),
          let srcURL = trouvailleResolveLocalFileURL(rawPath),
          FileManager.default.fileExists(atPath: srcURL.path) else {
      call.reject("SOURCE_VIDEO_NOT_FOUND")
      return
    }

    let outputName = call.getString("outputName")
    let reqWidth = call.getInt("width") ?? Int(call.getDouble("width") ?? 0)
    let reqHeight = call.getInt("height") ?? Int(call.getDouble("height") ?? 0)
    let reqFps = call.getInt("fps") ?? Int(call.getDouble("fps") ?? 0)
    let trimStart = max(0.0, call.getDouble("trimStart") ?? 0.0)
    let trimEndOpt = call.getDouble("trimEnd")
    let reqBitrate = call.getInt("bitrate") ?? Int(call.getDouble("bitrate") ?? 0)
    let reqCodec = (call.getString("codec") ?? "hevc10").lowercased()
    let saveToPhotos = call.getBool("saveToPhotos") ?? false
    let cubeBase64 = call.getString("cubeBase64")
    let vignette = max(0.0, min(1.0, call.getDouble("vignette") ?? 0.0))
    let halation = max(0.0, min(1.0, call.getDouble("halation") ?? 0.0))
    let bloom = max(0.0, min(1.0, call.getDouble("bloom") ?? 0.0))
    let grain = max(0.0, min(1.0, call.getDouble("grain") ?? 0.0))
    let gateWeave = call.getBool("gateWeave") ?? false
    let shutterFlicker = call.getBool("shutterFlicker") ?? false
    let preGrainSoften = max(0.0, min(1.0, call.getDouble("preGrainSoften") ?? 0.45))
    let mirrored = call.getBool("mirrored") ?? false
    let muteAudio = call.getBool("muteAudio") ?? false
    let rawAudioSources = call.getArray("audioSources") ?? []
    let audioSources: [JSObject] = rawAudioSources.compactMap { $0 as? JSObject }

    exportQueue.async { [weak self] in
      guard let self else {
        call.reject("EXPORT_UNAVAILABLE")
        return
      }
      guard let pipeline = self.metalPipeline else {
        call.reject("METAL_PIPELINE_UNAVAILABLE")
        return
      }

      let srcAsset = AVURLAsset(url: srcURL)
      guard let srcVideoTrack = srcAsset.tracks(withMediaType: .video).first else {
        call.reject("NO_VIDEO_TRACK")
        return
      }

      let assetDurSec = CMTimeGetSeconds(srcAsset.duration)
      guard assetDurSec.isFinite && assetDurSec > 0.05 else {
        call.reject("INVALID_VIDEO_DURATION")
        return
      }
      let clampedStart = min(trimStart, max(0.0, assetDurSec - 0.05))
      let clampedEnd: Double
      if let trimEndOpt, trimEndOpt > clampedStart + 0.05 {
        clampedEnd = min(trimEndOpt, assetDurSec)
      } else {
        clampedEnd = assetDurSec
      }
      let outDurationSec = max(0.05, clampedEnd - clampedStart)
      let timeRange = CMTimeRange(
        start: CMTime(seconds: clampedStart, preferredTimescale: 600),
        duration: CMTime(seconds: outDurationSec, preferredTimescale: 600)
      )

      let prefTransform = srcVideoTrack.preferredTransform
      let transformedSize = srcVideoTrack.naturalSize.applying(prefTransform)
      let displayW = max(2, Int(round(abs(transformedSize.width))))
      let displayH = max(2, Int(round(abs(transformedSize.height))))
      let outW = max(2, ((reqWidth > 0 ? reqWidth : displayW) / 2) * 2)
      let outH = max(2, ((reqHeight > 0 ? reqHeight : displayH) / 2) * 2)
      let srcFps = srcVideoTrack.nominalFrameRate > 0 ? Double(srcVideoTrack.nominalFrameRate) : 24.0
      let fps = reqFps > 0 ? max(1, min(60, reqFps)) : trouvailleSnapCadenceFps(srcFps)
      let bitrate = reqBitrate > 0 ? reqBitrate : trouvailleRecommendedVideoBitrate(width: outW, height: outH, fps: fps)

      let needsOrientationNormalize = (abs(prefTransform.b) > 0.01 || abs(prefTransform.c) > 0.01 || prefTransform.a < 0 || prefTransform.d < 0)
      let lutPair = cubeBase64.flatMap { pipeline.makeLutTexture(fromCubeBase64: $0) }

      let finalURL: URL
      do {
        let dir = try trouvailleDocumentsSubdir("pieces")
        let filename = self.sanitizedOutputFilename(outputName)
        finalURL = dir.appendingPathComponent(filename)
        if FileManager.default.fileExists(atPath: finalURL.path) {
          try? FileManager.default.removeItem(at: finalURL)
        }
      } catch {
        call.reject("STORAGE_UNAVAILABLE")
        return
      }

      let needsAudioSourceMux = !audioSources.isEmpty && !muteAudio
      let useDirectSinglePassAudio = !needsAudioSourceMux && !muteAudio && !srcAsset.tracks(withMediaType: .audio).isEmpty
      let tempVideoURL = needsAudioSourceMux
        ? FileManager.default.temporaryDirectory.appendingPathComponent("trouvaille-gpu-export-\(UUID().uuidString.lowercased()).mp4")
        : finalURL
      if tempVideoURL != finalURL && FileManager.default.fileExists(atPath: tempVideoURL.path) {
        try? FileManager.default.removeItem(at: tempVideoURL)
      }

      // 10-bit reader with BGRA fallback
      let buildReader: (OSType) throws -> (AVAssetReader, AVAssetReaderTrackOutput, AVAssetReaderTrackOutput?)? = { pixelFmt in
        let r = try AVAssetReader(asset: srcAsset)
        r.timeRange = timeRange
        let vSettings: [String: Any] = [
          kCVPixelBufferPixelFormatTypeKey as String: pixelFmt,
          kCVPixelBufferMetalCompatibilityKey as String: true,
        ]
        let vOut = AVAssetReaderTrackOutput(track: srcVideoTrack, outputSettings: vSettings)
        vOut.alwaysCopiesSampleData = false
        guard r.canAdd(vOut) else { return nil }
        r.add(vOut)

        var aOutOpt: AVAssetReaderTrackOutput?
        if useDirectSinglePassAudio, let srcAudioTrack = srcAsset.tracks(withMediaType: .audio).first {
          let pcmSettings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: 48_000,
            AVNumberOfChannelsKey: 2,
            AVLinearPCMBitDepthKey: 16,
            AVLinearPCMIsFloatKey: false,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false,
          ]
          let aOut = AVAssetReaderTrackOutput(track: srcAudioTrack, outputSettings: pcmSettings)
          aOut.alwaysCopiesSampleData = false
          if r.canAdd(aOut) {
            r.add(aOut)
            aOutOpt = aOut
          }
        }
        return (r, vOut, aOutOpt)
      }

      var activeReaderOpt: AVAssetReader?
      var activeVideoOutOpt: AVAssetReaderTrackOutput?
      var audioReaderOutput: AVAssetReaderTrackOutput?
      var firstVideoSample: CMSampleBuffer?

      if let halfTuple = try? buildReader(kCVPixelFormatType_64RGBAHalf),
         halfTuple.0.startReading(),
         let firstSample = halfTuple.1.copyNextSampleBuffer() {
        activeReaderOpt = halfTuple.0
        activeVideoOutOpt = halfTuple.1
        audioReaderOutput = halfTuple.2
        firstVideoSample = firstSample
      } else {
        do {
          guard let bgraTuple = try buildReader(kCVPixelFormatType_32BGRA) else {
            call.reject("READER_VIDEO_UNSUPPORTED")
            return
          }
          guard bgraTuple.0.startReading() else {
            bgraTuple.0.cancelReading()
            call.reject(bgraTuple.0.error?.localizedDescription ?? "READER_START_FAILED")
            return
          }
          activeReaderOpt = bgraTuple.0
          activeVideoOutOpt = bgraTuple.1
          audioReaderOutput = bgraTuple.2
          firstVideoSample = bgraTuple.1.copyNextSampleBuffer()
        } catch {
          call.reject(error.localizedDescription, "READER_INIT_FAILED")
          return
        }
      }

      guard let reader = activeReaderOpt, let videoReaderOutput = activeVideoOutOpt else {
        call.reject("READER_VIDEO_UNSUPPORTED")
        return
      }

      // Configure AVAssetWriter (10-bit HEVC Display P3 primary, H.264 automatic fallback)
      let writer: AVAssetWriter
      do {
        writer = try AVAssetWriter(outputURL: tempVideoURL, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true
      } catch {
        call.reject(error.localizedDescription, "WRITER_INIT_FAILED")
        return
      }

      var chosenCodec = "h264"
      var usesHalfFloat = false
      var videoWriterInput: AVAssetWriterInput?

      if reqCodec != "h264" {
        let hevcSettings: [String: Any] = [
          AVVideoCodecKey: AVVideoCodecType.hevc,
          AVVideoWidthKey: outW,
          AVVideoHeightKey: outH,
          AVVideoCompressionPropertiesKey: [
            AVVideoAverageBitRateKey: bitrate,
            AVVideoProfileLevelKey: kVTProfileLevel_HEVC_Main10_AutoLevel as String,
            AVVideoMaxKeyFrameIntervalKey: fps,
          ],
          AVVideoColorPropertiesKey: [
            AVVideoColorPrimariesKey: AVVideoColorPrimaries_P3_D65,
            AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
            AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
          ],
        ]
        let candidate = AVAssetWriterInput(mediaType: .video, outputSettings: hevcSettings)
        candidate.expectsMediaDataInRealTime = false
        if writer.canAdd(candidate) {
          writer.add(candidate)
          videoWriterInput = candidate
          chosenCodec = "hevc10"
          usesHalfFloat = true
        }
      }

      if videoWriterInput == nil {
        let h264Settings: [String: Any] = [
          AVVideoCodecKey: AVVideoCodecType.h264,
          AVVideoWidthKey: outW,
          AVVideoHeightKey: outH,
          AVVideoCompressionPropertiesKey: [
            AVVideoAverageBitRateKey: bitrate,
            AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
            AVVideoMaxKeyFrameIntervalKey: fps,
          ],
          AVVideoColorPropertiesKey: [
            AVVideoColorPrimariesKey: AVVideoColorPrimaries_P3_D65,
            AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
            AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
          ],
        ]
        let candidate = AVAssetWriterInput(mediaType: .video, outputSettings: h264Settings)
        candidate.expectsMediaDataInRealTime = false
        guard writer.canAdd(candidate) else {
          call.reject("WRITER_INPUT_UNSUPPORTED")
          return
        }
        writer.add(candidate)
        videoWriterInput = candidate
        chosenCodec = "h264"
        usesHalfFloat = false
      }

      guard let vWriteInput = videoWriterInput else {
        call.reject("WRITER_INPUT_UNSUPPORTED")
        return
      }

      let dstCVFormat: OSType = usesHalfFloat ? kCVPixelFormatType_64RGBAHalf : kCVPixelFormatType_32BGRA
      let dstMTLFormat: MTLPixelFormat = usesHalfFloat ? .rgba16Float : .bgra8Unorm
      let adaptor = AVAssetWriterInputPixelBufferAdaptor(
        assetWriterInput: vWriteInput,
        sourcePixelBufferAttributes: [
          kCVPixelBufferPixelFormatTypeKey as String: dstCVFormat,
          kCVPixelBufferWidthKey as String: outW,
          kCVPixelBufferHeightKey as String: outH,
          kCVPixelBufferMetalCompatibilityKey as String: true,
        ]
      )

      var audioWriterInput: AVAssetWriterInput?
      if audioReaderOutput != nil {
        let aSettings: [String: Any] = [
          AVFormatIDKey: kAudioFormatMPEG4AAC,
          AVNumberOfChannelsKey: 2,
          AVSampleRateKey: 48_000,
          AVEncoderBitRateKey: 192_000,
        ]
        let aIn = AVAssetWriterInput(mediaType: .audio, outputSettings: aSettings)
        aIn.expectsMediaDataInRealTime = false
        if writer.canAdd(aIn) {
          writer.add(aIn)
          audioWriterInput = aIn
        } else {
          audioReaderOutput = nil
        }
      }

      guard writer.startWriting() else {
        reader.cancelReading()
        writer.cancelWriting()
        try? FileManager.default.removeItem(at: tempVideoURL)
        call.reject(writer.error?.localizedDescription ?? "EXPORT_START_FAILED")
        return
      }
      writer.startSession(atSourceTime: .zero)

      // Reusable upright staging buffer only when source video track carries rotation metadata
      var uprightPool: CVPixelBufferPool?
      if needsOrientationNormalize {
        let pAttrs: [String: Any] = [
          kCVPixelBufferPixelFormatTypeKey as String: usesHalfFloat ? kCVPixelFormatType_64RGBAHalf : kCVPixelFormatType_32BGRA,
          kCVPixelBufferWidthKey as String: displayW,
          kCVPixelBufferHeightKey as String: displayH,
          kCVPixelBufferMetalCompatibilityKey as String: true,
        ]
        CVPixelBufferPoolCreate(kCFAllocatorDefault, nil, pAttrs as CFDictionary, &uprightPool)
      }

      let p3Space = CGColorSpace(name: CGColorSpace.displayP3)
        ?? CGColorSpace(name: CGColorSpace.sRGB)
        ?? CGColorSpaceCreateDeviceRGB()
      let trimStartCMTime = timeRange.start
      let shortEdge = max(1.0, min(Float(outW), Float(outH)))
      let blurRadiusPx = max(1.2, (shortEdge / 1080.0) * 3.2)

      // Pump video frames on GPU + optional audio in parallel using DispatchGroup
      let pumpGroup = DispatchGroup()
      let videoPumpQueue = DispatchQueue(label: "com.syntheticae.trouvaille.gpuexport.video", qos: .userInitiated)
      let audioPumpQueue = DispatchQueue(label: "com.syntheticae.trouvaille.gpuexport.audio", qos: .userInitiated)
      let ciOrientTransform = CGAffineTransform(
        a: prefTransform.a,
        b: -prefTransform.b,
        c: -prefTransform.c,
        d: prefTransform.d,
        tx: 0,
        ty: 0
      )
      var videoFrameIndex: Int64 = 0
      let hasAudioPump = (audioReaderOutput != nil && audioWriterInput != nil)
      let finishLock = NSLock()
      var videoFinished = false
      var audioFinished = !hasAudioPump
      var failedMessage: String?

      let finishVideo = {
        finishLock.lock()
        let shouldLeave = !videoFinished
        videoFinished = true
        finishLock.unlock()
        if shouldLeave {
          if writer.status == .writing {
            vWriteInput.markAsFinished()
          }
          pumpGroup.leave()
        }
      }

      let finishAudio = {
        finishLock.lock()
        let shouldLeave = !audioFinished
        audioFinished = true
        finishLock.unlock()
        if shouldLeave {
          if writer.status == .writing {
            audioWriterInput?.markAsFinished()
          }
          pumpGroup.leave()
        }
      }

      let abortPump: (String) -> Void = { message in
        finishLock.lock()
        if failedMessage == nil {
          failedMessage = message
        }
        finishLock.unlock()
        reader.cancelReading()
        finishVideo()
        finishAudio()
      }

      pumpGroup.enter()
      if hasAudioPump {
        pumpGroup.enter()
      }
      vWriteInput.requestMediaDataWhenReady(on: videoPumpQueue) { [weak self] in
        finishLock.lock()
        let done = videoFinished
        finishLock.unlock()
        if done { return }
        guard let self else {
          abortPump("EXPORT_DEALLOCATED")
          return
        }
        while vWriteInput.isReadyForMoreMediaData {
          if writer.status != .writing {
            abortPump(writer.error?.localizedDescription ?? "WRITER_FAILED")
            return
          }
          let sampleOpt: CMSampleBuffer?
          if let prefetched = firstVideoSample {
            sampleOpt = prefetched
            firstVideoSample = nil
          } else {
            sampleOpt = videoReaderOutput.copyNextSampleBuffer()
          }
          guard let sample = sampleOpt else {
            finishVideo()
            return
          }
          var frameFailed: String?
          autoreleasepool {
            guard let rawPB = CMSampleBufferGetImageBuffer(sample) else { return }
            let rawPTS = CMSampleBufferGetPresentationTimeStamp(sample)
            let shiftedPTS = CMTimeMaximum(.zero, CMTimeSubtract(rawPTS, trimStartCMTime))

            var inputPB = rawPB
            if needsOrientationNormalize, let uPool = uprightPool {
              var orientedBuf: CVPixelBuffer?
              if CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, uPool, &orientedBuf) == kCVReturnSuccess,
                 let ob = orientedBuf {
                var ci = CIImage(cvPixelBuffer: rawPB).transformed(by: ciOrientTransform)
                ci = ci.transformed(by: CGAffineTransform(translationX: -ci.extent.minX, y: -ci.extent.minY))
                self.ciContext.render(ci, to: ob, bounds: CGRect(x: 0, y: 0, width: displayW, height: displayH), colorSpace: p3Space)
                inputPB = ob
              }
            }

            guard let dstPool = adaptor.pixelBufferPool else {
              frameFailed = "PIXEL_BUFFER_POOL_UNAVAILABLE"
              return
            }
            var dstBuf: CVPixelBuffer?
            guard CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, dstPool, &dstBuf) == kCVReturnSuccess,
                  let outPB = dstBuf,
                  let dstWrap = pipeline.makeZeroCopyTexture(from: outPB, pixelFormat: dstMTLFormat),
                  let cb = pipeline.commandQueue.makeCommandBuffer() else {
              frameFailed = "METAL_BUFFER_ALLOC_FAILED"
              return
            }

            let srcW = Float(CVPixelBufferGetWidth(inputPB))
            let srcH = Float(CVPixelBufferGetHeight(inputPB))
            let t = Float(videoFrameIndex % 4096)
            let weaveX: Float = gateWeave ? ((sin(t * 0.73) * 0.0018 + cos(t * 1.91) * 0.0010)) : 0.0
            let weaveY: Float = gateWeave ? ((cos(t * 0.61) * 0.0018 + sin(t * 1.47) * 0.0010)) : 0.0
            let flickerEv: Float = shutterFlicker ? ((sin(t * 2.37) * 0.6 + cos(t * 5.13) * 0.4) * 0.022) : 0.0

            let uniforms = TrouvailleFilmUniforms(
              srcSize: SIMD2<Float>(srcW, srcH),
              dstSize: SIMD2<Float>(Float(outW), Float(outH)),
              cropTransform: TrouvailleMetalFilmPipeline.computeAspectFillCropTransform(
                srcW: srcW, srcH: srcH, dstW: Float(outW), dstH: Float(outH), residualZoom: 1.0
              ),
              effectsA: SIMD4<Float>(Float(vignette), Float(halation), Float(bloom), Float(grain)),
              effectsB: SIMD4<Float>(Float(preGrainSoften), 0.0, 0.18, flickerEv),
              motionAndFlags: SIMD4<Float>(weaveX, weaveY, mirrored ? 1.0 : 0.0, lutPair != nil ? 1.0 : 0.0),
              extra: SIMD4<Float>(t, Float(lutPair?.size ?? 33), blurRadiusPx, 0.0),
              smartLight: .zero,
              finishB: SIMD4<Float>(0.0, 1.0, 0.0, 0.0),
              tonePad: .zero
            )

            let exportSrcMTLFormat: MTLPixelFormat =
              CVPixelBufferGetPixelFormatType(inputPB) == kCVPixelFormatType_64RGBAHalf ? .rgba16Float : .bgra8Unorm
            if pipeline.encode(
              sourcePixelBuffer: inputPB,
              destinationTexture: dstWrap.texture,
              lutTexture: lutPair?.texture,
              uniforms: uniforms,
              commandBuffer: cb,
              sourcePixelFormat: exportSrcMTLFormat
            ) {
              let keepDst = dstWrap.cvTexture
              cb.addCompletedHandler { _ in _ = keepDst }
              cb.commit()
              cb.waitUntilCompleted()
              trouvailleAttachDisplayP3ColorMetadata(to: outPB)
              if adaptor.append(outPB, withPresentationTime: shiftedPTS) {
                videoFrameIndex += 1
              } else {
                frameFailed = writer.error?.localizedDescription ?? "GPU_FRAME_APPEND_FAILED"
              }
            } else {
              frameFailed = "METAL_ENCODE_FAILED"
            }
          }
          if let frameFailed {
            abortPump(frameFailed)
            return
          }
        }
      }

      if let aReadOut = audioReaderOutput, let aWriteIn = audioWriterInput {
        aWriteIn.requestMediaDataWhenReady(on: audioPumpQueue) {
          finishLock.lock()
          let done = audioFinished
          finishLock.unlock()
          if done { return }
          while aWriteIn.isReadyForMoreMediaData {
            if writer.status != .writing {
              abortPump(writer.error?.localizedDescription ?? "AUDIO_WRITER_FAILED")
              return
            }
            guard let sample = aReadOut.copyNextSampleBuffer() else {
              finishAudio()
              return
            }
            if let shifted = Self.shiftSampleBufferTime(sample, offset: trimStartCMTime) {
              if !aWriteIn.append(shifted) {
                abortPump(writer.error?.localizedDescription ?? "AUDIO_APPEND_FAILED")
                return
              }
            }
          }
        }
      }

      pumpGroup.notify(queue: self.exportQueue) { [weak self] in
        guard let self else { return }
        if reader.status == .failed {
          writer.cancelWriting()
          try? FileManager.default.removeItem(at: tempVideoURL)
          call.reject(reader.error?.localizedDescription ?? "READER_FAILED")
          return
        }
        finishLock.lock()
        let err = failedMessage
        finishLock.unlock()
        if let err {
          writer.cancelWriting()
          try? FileManager.default.removeItem(at: tempVideoURL)
          call.reject(err)
          return
        }

        writer.finishWriting { [weak self] in
          guard let self else { return }
          self.exportQueue.async {
            self.ciContext.clearCaches()
            if writer.status != .completed {
              try? FileManager.default.removeItem(at: tempVideoURL)
              call.reject(writer.error?.localizedDescription ?? "VIDEO_WRITE_FAILED")
              return
            }

            let finalizeResult: () -> Void = {
              let resolveDone: (Bool) -> Void = { saved in
                let webPath = self.bridge?.portablePath(fromLocalURL: finalURL)?.absoluteString ?? finalURL.absoluteString
                call.resolve([
                  "filePath": finalURL.path,
                  "webPath": webPath,
                  "durationSec": outDurationSec,
                  "width": outW,
                  "height": outH,
                  "codec": chosenCodec,
                  "savedToPhotos": saved,
                ])
              }
              if saveToPhotos {
                trouvailleSaveVideoFileToPhotos(finalURL) { saved, _ in
                  resolveDone(saved)
                }
              } else {
                resolveDone(false)
              }
            }

            if needsAudioSourceMux {
              // Lossless video bitstream passthrough + mixed audio sources!
              self.muxAndFinalizeExport(
                tempVideoURL: tempVideoURL,
                finalURL: finalURL,
                totalDurationSec: outDurationSec,
                audioSources: audioSources
              ) { muxErr in
                try? FileManager.default.removeItem(at: tempVideoURL)
                if let muxErr {
                  try? FileManager.default.removeItem(at: finalURL)
                  call.reject(muxErr)
                  return
                }
                finalizeResult()
              }
            } else {
              finalizeResult()
            }
          }
        }
      }
    }
  }

  private static func shiftSampleBufferTime(_ sampleBuffer: CMSampleBuffer, offset: CMTime) -> CMSampleBuffer? {
    var count: CMItemCount = 0
    guard CMSampleBufferGetSampleTimingInfoArray(sampleBuffer, entryCount: 0, arrayToFill: nil, entriesNeededOut: &count) == noErr,
          count > 0 else {
      return sampleBuffer
    }
    var timingInfo = [CMSampleTimingInfo](
      repeating: CMSampleTimingInfo(
        duration: .invalid,
        presentationTimeStamp: .invalid,
        decodeTimeStamp: .invalid
      ),
      count: Int(count)
    )
    guard CMSampleBufferGetSampleTimingInfoArray(sampleBuffer, entryCount: count, arrayToFill: &timingInfo, entriesNeededOut: &count) == noErr else {
      return sampleBuffer
    }
    for i in 0..<Int(count) {
      if timingInfo[i].presentationTimeStamp.isValid {
        timingInfo[i].presentationTimeStamp = CMTimeMaximum(.zero, CMTimeSubtract(timingInfo[i].presentationTimeStamp, offset))
      }
      if timingInfo[i].decodeTimeStamp.isValid {
        timingInfo[i].decodeTimeStamp = CMTimeMaximum(.zero, CMTimeSubtract(timingInfo[i].decodeTimeStamp, offset))
      }
    }
    var outBuffer: CMSampleBuffer?
    let status = CMSampleBufferCreateCopyWithNewTiming(
      allocator: kCFAllocatorDefault,
      sampleBuffer: sampleBuffer,
      sampleTimingEntryCount: count,
      sampleTimingArray: &timingInfo,
      sampleBufferOut: &outBuffer
    )
    return status == noErr ? outBuffer : nil
  }

  // MARK: - Legacy Frame-Bridge Export (Backward-Compatible Fallback + 10-bit HEVC Support)

  @objc func beginExport(_ call: CAPPluginCall) {
    let rawW = call.getInt("width") ?? Int(call.getDouble("width") ?? 1080)
    let rawH = call.getInt("height") ?? Int(call.getDouble("height") ?? 1350)
    let width = max(2, (rawW / 2) * 2)
    let height = max(2, (rawH / 2) * 2)
    let fps = max(1, min(60, call.getInt("fps") ?? Int(call.getDouble("fps") ?? 24)))
    let defaultBitrate = trouvailleRecommendedVideoBitrate(width: width, height: height, fps: fps)
    let bitrate = max(1_000_000, call.getInt("bitrate") ?? Int(call.getDouble("bitrate") ?? Double(defaultBitrate)))
    let outputName = call.getString("outputName")
    let codec = (call.getString("codec") ?? "h264").lowercased()

    exportQueue.async { [weak self] in
      guard let self else {
        call.reject("EXPORT_UNAVAILABLE")
        return
      }
      let jobId = UUID().uuidString.lowercased()
      let tempURL = FileManager.default.temporaryDirectory
        .appendingPathComponent("trouvaille-export-\(jobId).mp4")
      if FileManager.default.fileExists(atPath: tempURL.path) {
        try? FileManager.default.removeItem(at: tempURL)
      }

      let writer: AVAssetWriter
      do {
        writer = try AVAssetWriter(outputURL: tempURL, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true
      } catch {
        call.reject(error.localizedDescription, "WRITER_INIT_FAILED")
        return
      }

      var vInput: AVAssetWriterInput?
      if codec == "hevc10" {
        let hevcSettings: [String: Any] = [
          AVVideoCodecKey: AVVideoCodecType.hevc,
          AVVideoWidthKey: width,
          AVVideoHeightKey: height,
          AVVideoCompressionPropertiesKey: [
            AVVideoAverageBitRateKey: bitrate,
            AVVideoProfileLevelKey: kVTProfileLevel_HEVC_Main10_AutoLevel as String,
            AVVideoMaxKeyFrameIntervalKey: fps,
          ],
          AVVideoColorPropertiesKey: [
            AVVideoColorPrimariesKey: AVVideoColorPrimaries_P3_D65,
            AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
            AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
          ],
        ]
        let candidate = AVAssetWriterInput(mediaType: .video, outputSettings: hevcSettings)
        candidate.expectsMediaDataInRealTime = false
        if writer.canAdd(candidate) {
          writer.add(candidate)
          vInput = candidate
        }
      }

      if vInput == nil {
        let videoSettings: [String: Any] = [
          AVVideoCodecKey: AVVideoCodecType.h264,
          AVVideoWidthKey: width,
          AVVideoHeightKey: height,
          AVVideoCompressionPropertiesKey: [
            AVVideoAverageBitRateKey: bitrate,
            AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
            AVVideoMaxKeyFrameIntervalKey: fps,
          ],
          AVVideoColorPropertiesKey: [
            AVVideoColorPrimariesKey: AVVideoColorPrimaries_P3_D65,
            AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
            AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
          ],
        ]
        let candidate = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings)
        candidate.expectsMediaDataInRealTime = false
        guard writer.canAdd(candidate) else {
          call.reject("WRITER_INPUT_UNSUPPORTED")
          return
        }
        writer.add(candidate)
        vInput = candidate
      }

      guard let finalInput = vInput else {
        call.reject("WRITER_INPUT_UNSUPPORTED")
        return
      }

      let pixelAttrs: [String: Any] = [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey as String: width,
        kCVPixelBufferHeightKey as String: height,
        kCVPixelBufferCGImageCompatibilityKey as String: true,
        kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
      ]
      let adaptor = AVAssetWriterInputPixelBufferAdaptor(
        assetWriterInput: finalInput,
        sourcePixelBufferAttributes: pixelAttrs
      )

      guard writer.startWriting() else {
        call.reject(writer.error?.localizedDescription ?? "WRITER_START_FAILED")
        return
      }
      writer.startSession(atSourceTime: .zero)

      let job = ExportJob(
        id: jobId,
        width: width,
        height: height,
        fps: fps,
        outputName: outputName,
        tempURL: tempURL,
        writer: writer,
        videoInput: finalInput,
        adaptor: adaptor
      )
      self.jobsLock.lock()
      self.jobs[jobId] = job
      self.jobsLock.unlock()

      call.resolve(["jobId": jobId])
    }
  }

  @objc func appendFrame(_ call: CAPPluginCall) {
    guard let jobId = call.getString("jobId"), !jobId.isEmpty else {
      call.reject("MISSING_JOB_ID")
      return
    }
    let frameIndex = call.getInt("frameIndex") ?? Int(call.getDouble("frameIndex") ?? -1)
    guard frameIndex >= 0 else {
      call.reject("INVALID_FRAME_INDEX")
      return
    }
    guard let rawBase64 = call.getString("jpegBase64"), !rawBase64.isEmpty else {
      call.reject("MISSING_FRAME_DATA")
      return
    }

    exportQueue.async { [weak self] in
      guard let self else {
        call.reject("EXPORT_UNAVAILABLE")
        return
      }
      self.jobsLock.lock()
      let job = self.jobs[jobId]
      self.jobsLock.unlock()

      guard let job, !job.cancelled else {
        call.reject("JOB_NOT_FOUND")
        return
      }

      var appendError: String?
      autoreleasepool {
        let payload: String
        if let comma = rawBase64.firstIndex(of: ",") {
          payload = String(rawBase64[rawBase64.index(after: comma)...])
        } else {
          payload = rawBase64
        }
        guard let jpegData = Data(base64Encoded: payload, options: .ignoreUnknownCharacters),
              let src = CGImageSourceCreateWithData(jpegData as CFData, nil),
              let cgImage = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
          appendError = "INVALID_FRAME_JPEG"
          return
        }

        let deadline = CACurrentMediaTime() + 10.0
        while !job.videoInput.isReadyForMoreMediaData {
          if job.cancelled || job.writer.status == .failed || job.writer.status == .cancelled {
            appendError = "EXPORT_CANCELLED"
            return
          }
          if CACurrentMediaTime() > deadline {
            appendError = "WRITER_BACKPRESSURE_TIMEOUT"
            return
          }
          Thread.sleep(forTimeInterval: 0.005)
        }

        var pxBuffer: CVPixelBuffer?
        if let pool = job.adaptor.pixelBufferPool {
          CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &pxBuffer)
        } else {
          let attrs: [String: Any] = [
            kCVPixelBufferCGImageCompatibilityKey as String: true,
            kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
          ]
          CVPixelBufferCreate(
            kCFAllocatorDefault,
            job.width,
            job.height,
            kCVPixelFormatType_32BGRA,
            attrs as CFDictionary,
            &pxBuffer
          )
        }
        guard let pixelBuffer = pxBuffer else {
          appendError = "PIXEL_BUFFER_ALLOC_FAILED"
          return
        }

        CVPixelBufferLockBaseAddress(pixelBuffer, [])
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, []) }

        guard let baseAddr = CVPixelBufferGetBaseAddress(pixelBuffer) else {
          appendError = "PIXEL_BUFFER_LOCK_FAILED"
          return
        }
        let colorSpace = CGColorSpace(name: CGColorSpace.displayP3)
          ?? CGColorSpace(name: CGColorSpace.sRGB)
          ?? CGColorSpaceCreateDeviceRGB()
        let bitmapInfo = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue
        guard let ctx = CGContext(
          data: baseAddr,
          width: job.width,
          height: job.height,
          bitsPerComponent: 8,
          bytesPerRow: CVPixelBufferGetBytesPerRow(pixelBuffer),
          space: colorSpace,
          bitmapInfo: bitmapInfo
        ) else {
          appendError = "CGCONTEXT_CREATE_FAILED"
          return
        }

        let rect = CGRect(x: 0, y: 0, width: job.width, height: job.height)
        ctx.setFillColor(red: 0, green: 0, blue: 0, alpha: 1)
        ctx.fill(rect)
        ctx.interpolationQuality = .high
        ctx.draw(cgImage, in: rect)

        let pts = CMTime(value: CMTimeValue(frameIndex), timescale: CMTimeScale(job.fps))
        if job.adaptor.append(pixelBuffer, withPresentationTime: pts) {
          job.frameCount = max(job.frameCount, frameIndex + 1)
        } else {
          appendError = job.writer.error?.localizedDescription ?? "FRAME_APPEND_FAILED"
        }
      }

      if let appendError {
        call.reject(appendError)
      } else {
        call.resolve()
      }
    }
  }

  @objc func finishExport(_ call: CAPPluginCall) {
    guard let jobId = call.getString("jobId"), !jobId.isEmpty else {
      call.reject("MISSING_JOB_ID")
      return
    }
    let requestedDuration = call.getDouble("totalDurationSec") ?? 0.0
    let saveToPhotos = call.getBool("saveToPhotos") ?? false
    let rawAudioSources = call.getArray("audioSources") ?? []
    let audioSources: [JSObject] = rawAudioSources.compactMap { $0 as? JSObject }

    exportQueue.async { [weak self] in
      guard let self else {
        call.reject("EXPORT_UNAVAILABLE")
        return
      }
      self.jobsLock.lock()
      let job = self.jobs.removeValue(forKey: jobId)
      self.jobsLock.unlock()

      guard let job, !job.cancelled else {
        call.reject("JOB_NOT_FOUND")
        return
      }

      if job.frameCount <= 0 {
        job.writer.cancelWriting()
        try? FileManager.default.removeItem(at: job.tempURL)
        call.reject("NO_FRAMES_EXPORTED")
        return
      }

      job.videoInput.markAsFinished()
      job.writer.finishWriting { [weak self] in
        guard let self else { return }
        self.exportQueue.async {
          if job.writer.status != .completed {
            try? FileManager.default.removeItem(at: job.tempURL)
            call.reject(job.writer.error?.localizedDescription ?? "VIDEO_FINISH_FAILED")
            return
          }

          let fallbackDur = Double(job.frameCount) / Double(max(1, job.fps))
          let totalDurationSec = requestedDuration > 0.05 ? requestedDuration : fallbackDur

          let finalURL: URL
          do {
            let dir = try trouvailleDocumentsSubdir("pieces")
            let filename = self.sanitizedOutputFilename(job.outputName)
            finalURL = dir.appendingPathComponent(filename)
            if FileManager.default.fileExists(atPath: finalURL.path) {
              try? FileManager.default.removeItem(at: finalURL)
            }
          } catch {
            try? FileManager.default.removeItem(at: job.tempURL)
            call.reject("STORAGE_UNAVAILABLE")
            return
          }

          self.muxAndFinalizeExport(
            tempVideoURL: job.tempURL,
            finalURL: finalURL,
            totalDurationSec: totalDurationSec,
            audioSources: audioSources
          ) { muxError in
            try? FileManager.default.removeItem(at: job.tempURL)
            if let muxError {
              try? FileManager.default.removeItem(at: finalURL)
              call.reject(muxError)
              return
            }

            let resolveResult: (Bool) -> Void = { saved in
              let webPath = self.bridge?.portablePath(fromLocalURL: finalURL)?.absoluteString ?? finalURL.absoluteString
              call.resolve([
                "filePath": finalURL.path,
                "webPath": webPath,
                "durationSec": totalDurationSec,
                "savedToPhotos": saved,
              ])
            }

            if saveToPhotos {
              trouvailleSaveVideoFileToPhotos(finalURL) { saved, _ in
                resolveResult(saved)
              }
            } else {
              resolveResult(false)
            }
          }
        }
      }
    }
  }

  @objc func cancelExport(_ call: CAPPluginCall) {
    guard let jobId = call.getString("jobId"), !jobId.isEmpty else {
      call.resolve()
      return
    }
    exportQueue.async { [weak self] in
      guard let self else {
        call.resolve()
        return
      }
      self.jobsLock.lock()
      let job = self.jobs.removeValue(forKey: jobId)
      self.jobsLock.unlock()

      if let job {
        job.cancelled = true
        job.writer.cancelWriting()
        try? FileManager.default.removeItem(at: job.tempURL)
      }
      call.resolve()
    }
  }

  private func sanitizedOutputFilename(_ requested: String?) -> String {
    guard let raw = requested?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
      return "\(UUID().uuidString.lowercased()).mp4"
    }
    let lastComponent = URL(fileURLWithPath: raw).lastPathComponent
    let cleaned = lastComponent.replacingOccurrences(of: "..", with: "")
    guard !cleaned.isEmpty else { return "\(UUID().uuidString.lowercased()).mp4" }
    return cleaned.lowercased().hasSuffix(".mp4") ? cleaned : "\(cleaned).mp4"
  }

  /// Lossless video passthrough muxer: eliminates the 4th-generation AVAssetExportPresetHighestQuality video re-transcode!
  /// - Uses `AVAssetExportPresetPassthrough` directly when there is 0 or 1 unity-gain audio track.
  /// - Uses compressed video sample-buffer passthrough (`outputSettings: nil`) + `AVAssetReaderAudioMixOutput` -> AAC stereo 192kbps
  ///   when mixing multiple audio tracks or custom volumes, preserving 100% original video bitstream quality.
  private func muxAndFinalizeExport(
    tempVideoURL: URL,
    finalURL: URL,
    totalDurationSec: Double,
    audioSources: [JSObject],
    completion: @escaping (String?) -> Void
  ) {
    let videoAsset = AVURLAsset(url: tempVideoURL)
    let rawVideoDuration = videoAsset.duration
    let videoDurSec = CMTimeGetSeconds(rawVideoDuration)
    let clipDurationSec = (videoDurSec.isFinite && videoDurSec > 0.05) ? videoDurSec : max(0.1, totalDurationSec)
    let clipDuration = CMTime(seconds: clipDurationSec, preferredTimescale: 600)

    if !audioSources.isEmpty, let srcVideoTrack = videoAsset.tracks(withMediaType: .video).first {
      let composition = AVMutableComposition()
      var videoInserted = false
      if let compVideoTrack = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) {
        let insertDuration = (rawVideoDuration.isNumeric && videoDurSec > 0.05)
          ? CMTimeMinimum(clipDuration, rawVideoDuration)
          : clipDuration
        let videoRange = CMTimeRange(start: .zero, duration: insertDuration)
        do {
          try compVideoTrack.insertTimeRange(videoRange, of: srcVideoTrack, at: .zero)
          compVideoTrack.preferredTransform = srcVideoTrack.preferredTransform
          videoInserted = true
        } catch {
          videoInserted = false
        }
      }

      var audioMixParams: [AVMutableAudioMixInputParameters] = []
      var audioTracks: [AVAssetTrack] = []
      var needsVolumeOrMultiMix = false

      for srcObj in (videoInserted ? audioSources : []) {
        let rawPath = (srcObj["filePath"] as? String)
          ?? (srcObj["path"] as? String)
          ?? (srcObj["uri"] as? String)
          ?? ""
        guard let audioURL = trouvailleResolveLocalFileURL(rawPath),
              FileManager.default.fileExists(atPath: audioURL.path) else { continue }

        let volume = Float(max(0.0, min(1.0, trouvailleJsDouble(srcObj, "volume", default: trouvailleJsDouble(srcObj, "gain", default: 1.0)))))
        if volume <= 0.001 { continue }

        let audioAsset = AVURLAsset(url: audioURL)
        guard let srcAudioTrack = audioAsset.tracks(withMediaType: .audio).first else { continue }
        let srcTotalSec = CMTimeGetSeconds(audioAsset.duration)
        guard srcTotalSec.isFinite && srcTotalSec > 0.05 else { continue }

        let trimStart = max(0.0, min(trouvailleJsDouble(srcObj, "trimStart", default: 0.0), srcTotalSec - 0.05))
        let requestedEnd = srcObj["trimEnd"] != nil
          ? trouvailleJsDouble(srcObj, "trimEnd", default: srcTotalSec)
          : srcTotalSec
        let trimEnd = requestedEnd > trimStart + 0.05 ? min(requestedEnd, srcTotalSec) : srcTotalSec
        let segDur = max(0.05, trimEnd - trimStart)
        let shouldLoop = trouvailleJsBool(srcObj, "loop", default: true)

        guard let compAudioTrack = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else {
          continue
        }

        var cursorSec = 0.0
        var insertedAny = false
        var guardIterations = 0
        while cursorSec < clipDurationSec - 0.02 && guardIterations < 200 {
          guardIterations += 1
          let chunkSec = min(segDur, clipDurationSec - cursorSec)
          if chunkSec <= 0.01 { break }
          let srcRange = CMTimeRange(
            start: CMTime(seconds: trimStart, preferredTimescale: 600),
            duration: CMTime(seconds: chunkSec, preferredTimescale: 600)
          )
          let insertAt = CMTime(seconds: cursorSec, preferredTimescale: 600)
          if (try? compAudioTrack.insertTimeRange(srcRange, of: srcAudioTrack, at: insertAt)) != nil {
            insertedAny = true
          }
          cursorSec += chunkSec
          if !shouldLoop { break }
        }

        if insertedAny {
          if abs(volume - 1.0) > 0.02 { needsVolumeOrMultiMix = true }
          let params = AVMutableAudioMixInputParameters(track: compAudioTrack)
          params.setVolume(volume, at: .zero)
          audioMixParams.append(params)
          audioTracks.append(compAudioTrack)
        } else {
          composition.removeTrack(compAudioTrack)
        }
      }

      if videoInserted && !audioMixParams.isEmpty {
        if audioTracks.count > 1 { needsVolumeOrMultiMix = true }

        // Fast path: 1 unity-gain audio track -> pure AVAssetExportPresetPassthrough (ZERO re-transcode!).
        if !needsVolumeOrMultiMix,
           let exporter = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetPassthrough) {
          exporter.outputURL = finalURL
          exporter.outputFileType = .mp4
          exporter.shouldOptimizeForNetworkUse = true
          exporter.exportAsynchronously { [weak self] in
            if exporter.status == .completed {
              completion(nil)
            } else {
              try? FileManager.default.removeItem(at: finalURL)
              // Fallback to lossless video bitstream copy + stereo AAC audio encode
              self?.remuxVideoPassthroughWithMixedAudio(
                composition: composition,
                audioTracks: audioTracks,
                audioMixParams: audioMixParams,
                finalURL: finalURL,
                completion: completion
              )
            }
          }
          return
        }

        // Mixed / volume-adjusted audio: compressed video bitstream passthrough (0 video re-encode!) + stereo AAC 192kbps.
        remuxVideoPassthroughWithMixedAudio(
          composition: composition,
          audioTracks: audioTracks,
          audioMixParams: audioMixParams,
          finalURL: finalURL,
          completion: completion
        )
        return
      }
    }

    // No valid audio tracks: fast AVAssetExportPresetPassthrough for moov fast-start, fallback to direct move.
    if let passthrough = AVAssetExportSession(asset: videoAsset, presetName: AVAssetExportPresetPassthrough) {
      passthrough.outputURL = finalURL
      passthrough.outputFileType = .mp4
      passthrough.shouldOptimizeForNetworkUse = true
      passthrough.exportAsynchronously {
        if passthrough.status == .completed {
          completion(nil)
        } else {
          try? FileManager.default.removeItem(at: finalURL)
          do {
            try FileManager.default.moveItem(at: tempVideoURL, to: finalURL)
            completion(nil)
          } catch {
            completion(error.localizedDescription)
          }
        }
      }
      return
    }

    do {
      try FileManager.default.moveItem(at: tempVideoURL, to: finalURL)
      completion(nil)
    } catch {
      completion(error.localizedDescription)
    }
  }

  private func remuxVideoPassthroughWithMixedAudio(
    composition: AVMutableComposition,
    audioTracks: [AVAssetTrack],
    audioMixParams: [AVMutableAudioMixInputParameters],
    finalURL: URL,
    completion: @escaping (String?) -> Void
  ) {
    guard let compVideoTrack = composition.tracks(withMediaType: .video).first else {
      completion("VIDEO_TRACK_MISSING")
      return
    }
    do {
      if FileManager.default.fileExists(atPath: finalURL.path) {
        try? FileManager.default.removeItem(at: finalURL)
      }
      let reader = try AVAssetReader(asset: composition)
      let writer = try AVAssetWriter(outputURL: finalURL, fileType: .mp4)
      writer.shouldOptimizeForNetworkUse = true

      // nil outputSettings = pure compressed video bitstream passthrough (ZERO video re-transcode!).
      // MP4 containers require sourceFormatHint when outputSettings is nil.
      var videoFormatHint: CMFormatDescription?
      if let rawDesc = compVideoTrack.formatDescriptions.first {
        let cfDesc = rawDesc as AnyObject
        if CFGetTypeID(cfDesc) == CMFormatDescriptionGetTypeID() {
          videoFormatHint = (cfDesc as! CMFormatDescription)
        }
      }
      let videoOut = AVAssetReaderTrackOutput(track: compVideoTrack, outputSettings: nil)
      videoOut.alwaysCopiesSampleData = false
      let videoIn = AVAssetWriterInput(mediaType: .video, outputSettings: nil, sourceFormatHint: videoFormatHint)
      videoIn.expectsMediaDataInRealTime = false
      videoIn.transform = compVideoTrack.preferredTransform

      let pcmSettings: [String: Any] = [
        AVFormatIDKey: kAudioFormatLinearPCM,
        AVSampleRateKey: 48_000,
        AVNumberOfChannelsKey: 2,
        AVLinearPCMBitDepthKey: 16,
        AVLinearPCMIsFloatKey: false,
        AVLinearPCMIsBigEndianKey: false,
        AVLinearPCMIsNonInterleaved: false,
      ]
      let audioOut = AVAssetReaderAudioMixOutput(audioTracks: audioTracks, audioSettings: pcmSettings)
      let mix = AVMutableAudioMix()
      mix.inputParameters = audioMixParams
      audioOut.audioMix = mix
      audioOut.alwaysCopiesSampleData = false

      let aacSettings: [String: Any] = [
        AVFormatIDKey: kAudioFormatMPEG4AAC,
        AVNumberOfChannelsKey: 2,
        AVSampleRateKey: 48_000,
        AVEncoderBitRateKey: 192_000,
      ]
      let audioIn = AVAssetWriterInput(mediaType: .audio, outputSettings: aacSettings)
      audioIn.expectsMediaDataInRealTime = false

      guard reader.canAdd(videoOut), reader.canAdd(audioOut),
            writer.canAdd(videoIn), writer.canAdd(audioIn) else {
        completion("PASSTHROUGH_MUX_UNSUPPORTED")
        return
      }
      reader.add(videoOut)
      reader.add(audioOut)
      writer.add(videoIn)
      writer.add(audioIn)

      guard reader.startReading(), writer.startWriting() else {
        reader.cancelReading()
        writer.cancelWriting()
        completion(reader.error?.localizedDescription ?? writer.error?.localizedDescription ?? "PASSTHROUGH_MUX_START_FAILED")
        return
      }
      writer.startSession(atSourceTime: .zero)

      let group = DispatchGroup()
      let vq = DispatchQueue(label: "com.syntheticae.trouvaille.mux.video", qos: .userInitiated)
      let aq = DispatchQueue(label: "com.syntheticae.trouvaille.mux.audio", qos: .userInitiated)
      let muxLock = NSLock()
      var videoDone = false
      var audioDone = false
      var muxFailure: String?

      let finishMuxVideo = {
        muxLock.lock()
        let shouldLeave = !videoDone
        videoDone = true
        muxLock.unlock()
        if shouldLeave {
          if writer.status == .writing { videoIn.markAsFinished() }
          group.leave()
        }
      }

      let finishMuxAudio = {
        muxLock.lock()
        let shouldLeave = !audioDone
        audioDone = true
        muxLock.unlock()
        if shouldLeave {
          if writer.status == .writing { audioIn.markAsFinished() }
          group.leave()
        }
      }

      let abortMux: (String) -> Void = { msg in
        muxLock.lock()
        if muxFailure == nil { muxFailure = msg }
        muxLock.unlock()
        reader.cancelReading()
        finishMuxVideo()
        finishMuxAudio()
      }

      group.enter()
      group.enter()
      videoIn.requestMediaDataWhenReady(on: vq) {
        muxLock.lock()
        let done = videoDone
        muxLock.unlock()
        if done { return }
        while videoIn.isReadyForMoreMediaData {
          if writer.status != .writing {
            abortMux(writer.error?.localizedDescription ?? "PASSTHROUGH_MUX_VIDEO_FAILED")
            return
          }
          if let sample = videoOut.copyNextSampleBuffer() {
            if !videoIn.append(sample) {
              abortMux(writer.error?.localizedDescription ?? "PASSTHROUGH_MUX_VIDEO_APPEND_FAILED")
              return
            }
          } else {
            finishMuxVideo()
            return
          }
        }
      }

      audioIn.requestMediaDataWhenReady(on: aq) {
        muxLock.lock()
        let done = audioDone
        muxLock.unlock()
        if done { return }
        while audioIn.isReadyForMoreMediaData {
          if writer.status != .writing {
            abortMux(writer.error?.localizedDescription ?? "PASSTHROUGH_MUX_AUDIO_FAILED")
            return
          }
          if let sample = audioOut.copyNextSampleBuffer() {
            if !audioIn.append(sample) {
              abortMux(writer.error?.localizedDescription ?? "PASSTHROUGH_MUX_AUDIO_APPEND_FAILED")
              return
            }
          } else {
            finishMuxAudio()
            return
          }
        }
      }

      let notifyQueue = self.exportQueue
      group.notify(queue: notifyQueue) {
        muxLock.lock()
        let failed = muxFailure
        muxLock.unlock()
        if let failed {
          writer.cancelWriting()
          completion(failed)
          return
        }
        if reader.status == .failed {
          writer.cancelWriting()
          completion(reader.error?.localizedDescription ?? "PASSTHROUGH_MUX_READ_FAILED")
          return
        }
        writer.finishWriting {
          if writer.status == .completed {
            completion(nil)
          } else {
            completion(writer.error?.localizedDescription ?? "PASSTHROUGH_MUX_WRITE_FAILED")
          }
        }
      }
    } catch {
      completion(error.localizedDescription)
    }
  }
}
