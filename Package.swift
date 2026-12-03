// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "TouchLink",
    platforms: [.macOS(.v13)],
    products: [.executable(name: "TouchLink", targets: ["TouchLink"])],
    targets: [
        .target(name: "MTBridge", linkerSettings: [.linkedFramework("CoreFoundation")]),
        .executableTarget(name: "TouchLink", dependencies: ["MTBridge"])
    ]
)
