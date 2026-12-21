// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    // Capacitor derives this product name from the scoped npm package name
    // when it writes ios/App/CapApp-SPM/Package.swift.
    name: "ScholarcalCapacitorMeetingRecorder",
    platforms: [.iOS(.v15)],
    products: [
        .library(
            name: "ScholarcalCapacitorMeetingRecorder",
            targets: ["ScholarCalMeetingRecorderPlugin"]
        )
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", from: "8.0.0")
    ],
    targets: [
        .target(
            name: "ScholarCalMeetingRecorderPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                .product(name: "Cordova", package: "capacitor-swift-pm")
            ],
            path: "ios/Sources/ScholarCalMeetingRecorderPlugin"
        )
    ]
)
