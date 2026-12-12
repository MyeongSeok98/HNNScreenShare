import CoreMedia
import LiveKit
import ReplayKit
import VideoToolbox

// Called only from the broadcast queue. Bound the size, frame rate and number of buffers
// retained by WebRTC to limit memory use in the extension process.
final class ScreenFrames {
    private struct Frame {
        let pixels: CVPixelBuffer
        let orientation: CFTypeRef?
    }

    var isPaused = false
    private var capturer: BufferCapturer?
    private var lastFrame: Frame?
    private var lastSentAt: ContinuousClock.Instant?
    private var lastProcessedAt: ContinuousClock.Instant?
    private var pixelTransfer: VTPixelTransferSession?
    private var pool: CVPixelBufferPool?
    private var width = 0
    private var height = 0

    func setCapturer(_ capturer: BufferCapturer) {
        self.capturer = capturer
        sendLatest()
    }

    func process(_ sample: CMSampleBuffer) {
        guard !isPaused else { return }
        let now = ContinuousClock.now
        if let lastProcessedAt, lastProcessedAt.duration(to: now) < .seconds(1.0 / 15) { return }
        lastProcessedAt = now
        guard let image = CMSampleBufferGetImageBuffer(sample), let pixels = resize(image) else { return }
        let orientation = CMGetAttachment(sample, key: RPVideoSampleOrientationKey as CFString, attachmentModeOut: nil)
        lastFrame = Frame(pixels: pixels, orientation: orientation)
        sendLatest()
    }

    func repeatIfIdle() {
        if let lastSentAt, lastSentAt.duration(to: .now) < .seconds(1) { return }
        sendLatest()
    }

    func reset() {
        capturer = nil
        lastFrame = nil
        pool = nil
        pixelTransfer = nil
        isPaused = false
        lastSentAt = nil
        lastProcessedAt = nil
    }

    private func sendLatest() {
        guard !isPaused, let lastFrame, let capturer else { return }

        var format: CMVideoFormatDescription?
        guard CMVideoFormatDescriptionCreateForImageBuffer(allocator: nil, imageBuffer: lastFrame.pixels,
                                                           formatDescriptionOut: &format) == noErr,
              let format else { return }
        var timing = CMSampleTimingInfo(duration: .invalid,
                                        presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()),
                                        decodeTimeStamp: .invalid)
        var sample: CMSampleBuffer?
        guard CMSampleBufferCreateReadyWithImageBuffer(allocator: nil, imageBuffer: lastFrame.pixels,
                                                      formatDescription: format, sampleTiming: &timing,
                                                      sampleBufferOut: &sample) == noErr,
              let sample else { return }
        if let orientation = lastFrame.orientation {
            CMSetAttachment(sample, key: RPVideoSampleOrientationKey as CFString, value: orientation,
                            attachmentMode: kCMAttachmentMode_ShouldPropagate)
        }
        capturer.capture(sample)
        lastSentAt = .now
    }

    private func resize(_ input: CVPixelBuffer) -> CVPixelBuffer? {
        let inputWidth = CVPixelBufferGetWidth(input)
        let inputHeight = CVPixelBufferGetHeight(input)
        guard inputWidth >= 2, inputHeight >= 2 else { return nil }

        let scale = min(1, 960.0 / Double(max(inputWidth, inputHeight)))
        let outputWidth = max(2, Int(Double(inputWidth) * scale) / 2 * 2)
        let outputHeight = max(2, Int(Double(inputHeight) * scale) / 2 * 2)

        if pool == nil || width != outputWidth || height != outputHeight {
            let attributes: [String: Any] = [
                kCVPixelBufferWidthKey as String: outputWidth,
                kCVPixelBufferHeightKey as String: outputHeight,
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
                kCVPixelBufferIOSurfacePropertiesKey as String: [:] as [String: String]
            ]
            pool = nil
            guard CVPixelBufferPoolCreate(nil, nil, attributes as CFDictionary, &pool) == kCVReturnSuccess else { return nil }
            width = outputWidth
            height = outputHeight
        }
        if pixelTransfer == nil {
            guard VTPixelTransferSessionCreate(allocator: nil, pixelTransferSessionOut: &pixelTransfer) == noErr else { return nil }
        }

        guard let pool, let pixelTransfer else { return nil }
        var result: CVPixelBuffer?
        let allocation = [kCVPixelBufferPoolAllocationThresholdKey as String: 4] as CFDictionary
        guard CVPixelBufferPoolCreatePixelBufferWithAuxAttributes(nil, pool, allocation, &result) == kCVReturnSuccess,
              let result, VTPixelTransferSessionTransferImage(pixelTransfer, from: input, to: result) == noErr else { return nil }
        return result
    }
}
