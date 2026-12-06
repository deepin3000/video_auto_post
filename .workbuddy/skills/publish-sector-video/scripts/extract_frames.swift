import Foundation
import AVFoundation
import AppKit

let args = CommandLine.arguments
guard args.count >= 3 else {
    print("usage: extract_frames <video> <outdir>")
    exit(2)
}
let videoPath = args[1]
let outDir = args[2]
try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)

let url = URL(fileURLWithPath: videoPath)
let asset = AVAsset(url: url)
let duration = asset.duration.seconds
let size = asset.tracks(withMediaType: .video).first?.naturalSize ?? .zero
print(String(format: "duration=%.3f size=%.0fx%.0f", duration, size.width, size.height))

let gen = AVAssetImageGenerator(asset: asset)
gen.appliesPreferredTrackTransform = true
gen.requestedTimeToleranceBefore = CMTime(value: 1, timescale: 30)
gen.requestedTimeToleranceAfter = CMTime(value: 1, timescale: 30)

var times: [(String, Double)] = [("first", 0.05)]
let offsets = [0.05, 0.3, 0.6, 1.0, 1.5, 2.0, 3.0, 5.0]
for (i, off) in offsets.enumerated() {
    let t = max(0, duration - off)
    times.append(("last-\(i)-\(Int(off * 10))", t))
}

for (name, sec) in times {
    let cm = CMTime(seconds: sec, preferredTimescale: 600)
    do {
        let cg = try gen.copyCGImage(at: cm, actualTime: nil)
        let rep = NSBitmapImageRep(cgImage: cg)
        guard let data = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.92]) else { continue }
        let out = "\(outDir)/\(name).jpg"
        try data.write(to: URL(fileURLWithPath: out))
        print("saved \(out)")
    } catch {
        print("failed \(name): \(error)")
    }
}
