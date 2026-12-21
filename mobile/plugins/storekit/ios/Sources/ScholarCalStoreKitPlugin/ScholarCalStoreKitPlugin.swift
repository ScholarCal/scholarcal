import Foundation
import UIKit
import Capacitor
import StoreKit

@objc(ScholarCalStoreKitPlugin)
public class ScholarCalStoreKitPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ScholarCalStoreKitPlugin"
    public let jsName = "ScholarCalStoreKit"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getProducts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "currentEntitlements", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restore", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "manageSubscriptions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finishTransaction", returnType: CAPPluginReturnPromise)
    ]

    private var transactionUpdatesTask: Task<Void, Never>?

    override public func load() {
        transactionUpdatesTask = Task { [weak self] in
            for await result in Transaction.updates {
                guard !Task.isCancelled else { return }
                guard case .verified(let transaction) = result else { continue }
                self?.notifyListeners("transactionUpdate", data: self?.serialize(result, transaction: transaction) ?? [:])
                // The JavaScript layer finishes only after the ScholarCal API
                // independently verifies and stores Apple's JWS.
            }
        }
    }

    deinit {
        transactionUpdatesTask?.cancel()
    }

    @objc func getProducts(_ call: CAPPluginCall) {
        guard let productIds = validatedProductIds(call) else { return }
        Task {
            do {
                let products = try await Product.products(for: productIds)
                let serialized = products
                    .sorted { $0.price < $1.price }
                    .map(serializeProduct)
                call.resolve(["products": serialized])
            } catch {
                call.unavailable("Unable to load App Store products.")
            }
        }
    }

    @objc func purchase(_ call: CAPPluginCall) {
        let productId = call.getString("productId", "")
        guard !productId.isEmpty else {
            call.unavailable("A product ID is required.")
            return
        }
        let rawToken = call.getString("appAccountToken", "")
        guard let accountToken = UUID(uuidString: rawToken) else {
            call.unavailable("A valid ScholarCal account token is required.")
            return
        }

        Task {
            do {
                guard let product = try await Product.products(for: [productId]).first else {
                    call.unavailable("This App Store product is unavailable.")
                    return
                }
                let result = try await product.purchase(options: [.appAccountToken(accountToken)])
                switch result {
                case .success(let verification):
                    switch verification {
                    case .verified(let transaction):
                        call.resolve([
                            "status": "purchased",
                            "transaction": serialize(verification, transaction: transaction)
                        ])
                    case .unverified(_, let verificationError):
                        _ = verificationError
                        call.unavailable("StoreKit could not verify this purchase.")
                    }
                case .pending:
                    call.resolve(["status": "pending"])
                case .userCancelled:
                    call.resolve(["status": "cancelled"])
                @unknown default:
                    call.unavailable("StoreKit returned an unknown purchase state.")
                }
            } catch {
                call.unavailable("Unable to complete the App Store purchase.")
            }
        }
    }

    @objc func currentEntitlements(_ call: CAPPluginCall) {
        guard let productIds = validatedProductIds(call) else { return }
        Task {
            let result = await collectCurrentEntitlements(productIds: Set(productIds))
            call.resolve(result)
        }
    }

    @objc func restore(_ call: CAPPluginCall) {
        guard let productIds = validatedProductIds(call) else { return }
        Task {
            do {
                try await AppStore.sync()
                let result = await collectCurrentEntitlements(productIds: Set(productIds))
                call.resolve(result)
            } catch {
                call.unavailable("Unable to restore App Store purchases.")
            }
        }
    }

    @objc func manageSubscriptions(_ call: CAPPluginCall) {
        #if targetEnvironment(macCatalyst)
        call.resolve(["status": "unsupported"])
        #else
        if ProcessInfo.processInfo.isiOSAppOnMac {
            // Apple's in-app management sheet is unsupported for iOS apps
            // running on Apple silicon.
            call.resolve(["status": "unsupported"])
            return
        }

        Task { @MainActor in
            guard let scene = UIApplication.shared.connectedScenes
                .compactMap({ $0 as? UIWindowScene })
                .first(where: { $0.activationState == .foregroundActive })
            else {
                call.unavailable("A foreground window is required to manage subscriptions.")
                return
            }
            do {
                try await AppStore.showManageSubscriptions(in: scene)
                call.resolve(["status": "presented"])
            } catch {
                call.unavailable("Unable to open App Store subscription management.")
            }
        }
        #endif
    }

    @objc func finishTransaction(_ call: CAPPluginCall) {
        let rawTransactionId = call.getString("transactionId", "")
        guard let transactionId = UInt64(rawTransactionId) else {
            call.unavailable("A valid transaction ID is required.")
            return
        }

        Task {
            for await result in Transaction.unfinished {
                guard case .verified(let transaction) = result, transaction.id == transactionId else { continue }
                await transaction.finish()
                call.resolve(["finished": true])
                return
            }
            // Idempotent: a transaction absent from unfinished has already
            // been finished by this installation or another app process.
            call.resolve(["finished": false])
        }
    }

    private func validatedProductIds(_ call: CAPPluginCall) -> [String]? {
        let rawIds = call.getArray("productIds", []).compactMap { $0 as? String }
        let productIds = Array(Set(rawIds.filter { !$0.isEmpty }))
        guard !productIds.isEmpty && productIds.count <= 8 else {
            call.unavailable("Between one and eight product IDs are required.")
            return nil
        }
        return productIds
    }

    private func collectCurrentEntitlements(productIds: Set<String>) async -> [String: Any] {
        var transactions: [[String: Any]] = []
        var environment = "unknown"
        for await result in Transaction.currentEntitlements {
            guard case .verified(let transaction) = result else { continue }
            guard productIds.contains(transaction.productID) else { continue }
            let serialized = serialize(result, transaction: transaction)
            transactions.append(serialized)
            environment = serialized["environment"] as? String ?? environment
        }
        return ["environment": environment, "transactions": transactions]
    }

    private func serialize(
        _ verification: VerificationResult<Transaction>,
        transaction: Transaction
    ) -> [String: Any] {
        return [
            "transactionId": String(transaction.id),
            "productId": transaction.productID,
            "environment": serializeEnvironment(transaction),
            "signedTransaction": verification.jwsRepresentation
        ]
    }

    private func serializeEnvironment(_ transaction: Transaction) -> String {
        let rawValue: String
        if #available(iOS 16.0, *) {
            rawValue = transaction.environment.rawValue
        } else {
            rawValue = transaction.environmentStringRepresentation
        }
        switch rawValue.lowercased() {
        case "production": return "production"
        case "sandbox": return "sandbox"
        case "xcode": return "xcode"
        default: return "unknown"
        }
    }

    private func serializeProduct(_ product: Product) -> [String: Any] {
        var result: [String: Any] = [
            "id": product.id,
            "displayName": product.displayName,
            "description": product.description,
            "displayPrice": product.displayPrice,
            "price": NSDecimalNumber(decimal: product.price).stringValue
        ]
        if let period = product.subscription?.subscriptionPeriod {
            result["subscriptionPeriod"] = [
                "unit": serializePeriodUnit(period.unit),
                "value": period.value
            ]
        }
        return result
    }

    private func serializePeriodUnit(_ unit: Product.SubscriptionPeriod.Unit) -> String {
        switch unit {
        case .day: return "day"
        case .week: return "week"
        case .month: return "month"
        case .year: return "year"
        @unknown default: return "unknown"
        }
    }
}
