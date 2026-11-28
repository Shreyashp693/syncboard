import Foundation
import Cocoa

let bundle = CFBundleCreate(kCFAllocatorDefault, NSURL(fileURLWithPath: "/System/Library/PrivateFrameworks/MediaRemote.framework"))

typealias GetInfoFn = @convention(c) (DispatchQueue, @escaping ([String: Any]) -> Void) -> Void
typealias SendCmdFn = @convention(c) (Int32, AnyObject?) -> Bool
typealias SetElapsedFn = @convention(c) (Double) -> Void

func getPtr(_ name: String) -> UnsafeMutableRawPointer? {
    guard let b = bundle else { return nil }
    return CFBundleGetFunctionPointerForName(b, name as CFString)
}

func postMediaKey(_ key: Int32) {
    func doKey(down: Bool) {
        let flags = NSEvent.ModifierFlags(rawValue: down ? 0xa00 : 0xb00)
        let data1 = Int((key << 16) | (down ? 0xa00 : 0xb00))
        let ev = NSEvent.otherEvent(
            with: .systemDefined,
            location: .zero,
            modifierFlags: flags,
            timestamp: 0,
            windowNumber: 0,
            context: nil,
            subtype: 8,
            data1: data1,
            data2: -1
        )
        ev?.cgEvent?.post(tap: .cghidEventTap)
    }
    doKey(down: true)
    usleep(20000)
    doKey(down: false)
}

let args = CommandLine.arguments
let cmd = args.count > 1 ? args[1] : "info"

if cmd == "info" {
    var result: [String: Any] = [
        "playing": false,
        "title": "",
        "artist": "",
        "album": "",
        "duration": 0,
        "position": 0,
        "source": "Spotify",
        "artBase64": ""
    ]

    let group = DispatchGroup()
    if let ptr = getPtr("MRMediaRemoteGetNowPlayingInfo") {
        group.enter()
        let fn = unsafeBitCast(ptr, to: GetInfoFn.self)
        fn(DispatchQueue.global()) { info in
            let title = info["kMRMediaRemoteNowPlayingInfoTitle"] as? String ?? ""
            let artist = info["kMRMediaRemoteNowPlayingInfoArtist"] as? String ?? ""
            let album = info["kMRMediaRemoteNowPlayingInfoAlbum"] as? String ?? ""
            let rate = (info["kMRMediaRemoteNowPlayingInfoPlaybackRate"] as? NSNumber)?.doubleValue ?? 0.0
            let duration = (info["kMRMediaRemoteNowPlayingInfoDuration"] as? NSNumber)?.doubleValue ?? 0.0
            var elapsed = (info["kMRMediaRemoteNowPlayingInfoElapsedTime"] as? NSNumber)?.doubleValue ?? 0.0

            if let ts = info["kMRMediaRemoteNowPlayingInfoTimestamp"] as? Date, rate > 0 {
                elapsed += Date().timeIntervalSince(ts) * rate
            }
            if duration > 0 && elapsed > duration {
                elapsed = duration
            }

            result["title"] = title
            result["artist"] = artist
            result["album"] = album
            result["playing"] = rate > 0
            result["duration"] = Int(duration.rounded())
            result["position"] = Int(max(0, elapsed).rounded())

            if let artData = info["kMRMediaRemoteNowPlayingInfoArtworkData"] as? Data {
                let mime = info["kMRMediaRemoteNowPlayingInfoArtworkMIMEType"] as? String ?? "image/jpeg"
                result["artBase64"] = "data:\(mime);base64,\(artData.base64EncodedString())"
            }
            group.leave()
        }
    }

    _ = group.wait(timeout: .now() + 1.2)
    if let jsonData = try? JSONSerialization.data(withJSONObject: result, options: []),
       let jsonStr = String(data: jsonData, encoding: .utf8) {
        print(jsonStr)
    } else {
        print("{}")
    }
} else if cmd == "seek" {
    let sec = args.count > 2 ? (Double(args[2]) ?? 0.0) : 0.0
    if let ptr = getPtr("MRMediaRemoteSetElapsedTime") {
        let fn = unsafeBitCast(ptr, to: SetElapsedFn.self)
        fn(sec)
        print("{\"ok\":true,\"action\":\"seek\",\"position\":\(Int(sec))}")
    } else {
        print("{\"ok\":false}")
    }
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.1))
} else {
    let mrMap: [String: Int32] = ["play": 0, "pause": 1, "playpause": 2, "stop": 3, "next": 4, "prev": 5]
    let hidMap: [String: Int32] = ["play": 16, "pause": 16, "playpause": 16, "next": 17, "prev": 18]

    var ok = false
    if let code = mrMap[cmd], let ptr = getPtr("MRMediaRemoteSendCommand") {
        let fn = unsafeBitCast(ptr, to: SendCmdFn.self)
        ok = fn(code, nil)
    }
    if let hid = hidMap[cmd] {
        postMediaKey(hid)
        ok = true
    }
    print("{\"ok\":\(ok),\"action\":\"\(cmd)\"}")
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.15))
}
