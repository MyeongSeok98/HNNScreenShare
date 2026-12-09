import AVFoundation
import AudioToolbox
import CoreGraphics
import CoreMedia
import Darwin
import Dispatch
import Foundation
import ScreenCaptureKit

private let sampleRate = 48_000

private func report(_ message: String) {
    FileHandle.standardError.write(Data((message + "\n").utf8))
}

private func windowOwner(_ windowID: CGWindowID) -> pid_t? {
    let windows = CGWindowListCopyWindowInfo(.optionIncludingWindow, windowID) as? [[String: Any]]
    return (windows?.first?[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value
}

private final class AudioOutput: NSObject, SCStreamOutput, SCStreamDelegate {
    private var ready = false
    private let output = FileHandle.standardOutput

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        report("CAPTURE_STOPPED \((error as NSError).code)")
        exit(EXIT_FAILURE)
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, sample.isValid, CMSampleBufferDataIsReady(sample),
              let description = sample.formatDescription,
              let audioDescription = CMAudioFormatDescriptionGetStreamBasicDescription(description)?.pointee,
              audioDescription.mFormatID == kAudioFormatLinearPCM,
              audioDescription.mFormatFlags & kAudioFormatFlagIsFloat != 0,
              audioDescription.mFormatFlags & kAudioFormatFlagIsBigEndian == 0,
              audioDescription.mBitsPerChannel == 32,
              audioDescription.mChannelsPerFrame == 2,
              audioDescription.mSampleRate == Double(sampleRate),
              (1...sampleRate).contains(sample.numSamples) else { return }

        let interleaved = audioDescription.mFormatFlags & kAudioFormatFlagIsNonInterleaved == 0
        let frames = sample.numSamples
        guard let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(sampleRate),
                                         channels: 2, interleaved: interleaved),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames)) else { return }
        buffer.frameLength = AVAudioFrameCount(frames)
        guard CMSampleBufferCopyPCMDataIntoAudioBufferList(sample, at: 0, frameCount: Int32(frames),
                                                          into: buffer.mutableAudioBufferList) == noErr,
              let channels = buffer.floatChannelData else { return }

        let pcm: Data
        if interleaved {
            pcm = Data(bytes: channels[0], count: frames * 2 * MemoryLayout<Float>.size)
        } else {
            var samples = [Float](repeating: 0, count: frames * 2)
            for frame in 0..<frames {
                samples[2 * frame] = channels[0][frame]
                samples[2 * frame + 1] = channels[1][frame]
            }
            pcm = samples.withUnsafeBufferPointer { Data(buffer: $0) }
        }

        if !ready {
            ready = true
            report("READY")
        }
        do {
            try output.write(contentsOf: pcm)
        } catch {
            exit(EXIT_FAILURE)
        }
    }
}

@main
private struct CaptureMac {
    static func main() async {
        let args = Array(CommandLine.arguments.dropFirst())
        if args == ["--request-permission"] {
            let allowed = CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess()
            exit(allowed ? EXIT_SUCCESS : EXIT_FAILURE)
        }
        guard args.count == 2, let windowID = CGWindowID(args[0]), windowID > 0,
              let parentPID = pid_t(args[1]), parentPID > 0, getppid() == parentPID else {
            report("INVALID_WINDOW_REQUEST")
            exit(EXIT_FAILURE)
        }

        do {
            let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false)
            guard let window = content.windows.first(where: { $0.windowID == windowID }),
                  let owner = window.owningApplication, owner.processID != parentPID,
                  windowOwner(windowID) == owner.processID,
                  let display = content.displays.first(where: { $0.frame.intersects(window.frame) }) else {
                report("WINDOW_UNAVAILABLE")
                exit(EXIT_FAILURE)
            }

            // ScreenCaptureKit scopes audio to the app that owns the selected window.
            let filter = SCContentFilter(display: display, including: [owner], exceptingWindows: [])
            let config = SCStreamConfiguration()
            config.capturesAudio = true
            config.excludesCurrentProcessAudio = true
            config.sampleRate = sampleRate
            config.channelCount = 2
            config.width = 64
            config.height = 64
            config.minimumFrameInterval = CMTime(value: 1, timescale: 1)

            let output = AudioOutput()
            let stream = SCStream(filter: filter, configuration: config, delegate: output)
            // Keep the documented screen/audio stream setup. AudioOutput drops the screen frames.
            try stream.addStreamOutput(output, type: .screen,
                                       sampleHandlerQueue: DispatchQueue(label: "org.hnnshare.desktop.screen"))
            try stream.addStreamOutput(output, type: .audio,
                                       sampleHandlerQueue: DispatchQueue(label: "org.hnnshare.desktop.audio"))
            try await stream.startCapture()
            while getppid() == parentPID && windowOwner(windowID) == owner.processID {
                try await Task.sleep(nanoseconds: 500_000_000)
            }
            try await stream.stopCapture()
            withExtendedLifetime(output) {}
        } catch {
            report("AUDIO_ERROR \((error as NSError).code)")
            exit(EXIT_FAILURE)
        }
    }
}
