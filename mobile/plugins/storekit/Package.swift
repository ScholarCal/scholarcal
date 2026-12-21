// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    // Capacitor derives this product name from the scoped npm package name
    // when it writes ios/App/CapApp-SPM/Package.swift.
    name: "ScholarcalCapacitorStorekit",
    platforms: [.iOS(.v15)],
    products: [
        .library(
            name: "ScholarcalCapacitorStorekit",
            targets: ["ScholarCalStoreKitPlugin"]
        )
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", from: "8.0.0")
    ],
    targets: [
        .target(
            name: "ScholarCalStoreKitPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                .product(name: "Cordova", package: "capacitor-swift-pm")
            ],
            path: "ios/Sources/ScholarCalStoreKitPlugin"
        )
    ]
)
