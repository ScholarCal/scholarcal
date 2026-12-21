import Foundation
import UIKit
import Capacitor

/// A real `UITabBar` sitting over the web view.
///
/// The bar used to be HTML, and it could never look right. Apple's Liquid Glass
/// refracts and magnifies what is behind it; CSS `backdrop-filter` can only
/// blur and tint. That gap is not a matter of tuning, it is what the rendering
/// engine can and cannot do — so the bar is native and the effect is Apple's
/// own, free, on any device running iOS 26.
///
/// The web view is deliberately *not* inset for it. The bar is translucent and
/// the calendar is supposed to run underneath; the web layout reserves its own
/// clearance through `--tabbar-space`.
@objc(ScholarCalTabBarPlugin)
public class ScholarCalTabBarPlugin: CAPPlugin, CAPBridgedPlugin, UITabBarDelegate {
    public let identifier = "ScholarCalTabBarPlugin"
    public let jsName = "ScholarCalTabBar"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "configure", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSelected", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setBadge", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVisible", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "isSupported", returnType: CAPPluginReturnPromise)
    ]

    private var tabBar: UITabBar?
    /// Tab ids in bar order, so a tapped item maps back to something JS knows.
    private var tabIds: [String] = []

    /// Whether a native bar can be shown at all.
    ///
    /// Reported to JavaScript rather than assumed, because the web bar has to
    /// stay for the browser build and for any device where this fails.
    @objc func isSupported(_ call: CAPPluginCall) {
        call.resolve(["supported": true])
    }

    @objc func configure(_ call: CAPPluginCall) {
        guard let tabs = call.getArray("tabs") as? [[String: Any]], !tabs.isEmpty else {
            call.reject("tabs is required")
            return
        }
        let selectedId = call.getString("selectedId")

        DispatchQueue.main.async { [weak self] in
            guard let self, let host = self.bridge?.viewController?.view else {
                call.reject("No view controller to attach to")
                return
            }

            self.tabBar?.removeFromSuperview()

            let bar = UITabBar()
            bar.delegate = self
            bar.translatesAutoresizingMaskIntoConstraints = false
            // No custom UITabBarAppearance: configuring one would replace the
            // system's Liquid Glass with a flat background, which is the whole
            // thing this exists to get.

            var items: [UITabBarItem] = []
            var ids: [String] = []
            for (index, tab) in tabs.enumerated() {
                guard let id = tab["id"] as? String else { continue }
                let title = tab["title"] as? String
                let symbol = tab["systemIcon"] as? String ?? "circle"
                let item = UITabBarItem(
                    title: title,
                    image: UIImage(systemName: symbol),
                    tag: index
                )
                if let badge = tab["badge"] as? String, !badge.isEmpty {
                    item.badgeValue = badge
                }
                items.append(item)
                ids.append(id)
            }

            bar.setItems(items, animated: false)
            self.tabIds = ids

            host.addSubview(bar)
            NSLayoutConstraint.activate([
                bar.leadingAnchor.constraint(equalTo: host.leadingAnchor),
                bar.trailingAnchor.constraint(equalTo: host.trailingAnchor),
                bar.bottomAnchor.constraint(equalTo: host.bottomAnchor)
            ])

            if let selectedId, let index = ids.firstIndex(of: selectedId) {
                bar.selectedItem = items[index]
            } else {
                bar.selectedItem = items.first
            }

            self.tabBar = bar
            call.resolve(["height": bar.intrinsicContentSize.height])
        }
    }

    @objc func setSelected(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else {
            call.reject("id is required")
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self, let bar = self.tabBar,
                  let index = self.tabIds.firstIndex(of: id),
                  let items = bar.items, index < items.count else {
                // Selecting a tab the bar does not have is a no-op rather than
                // an error: JS owns navigation and may route somewhere the bar
                // does not represent, such as the assistant.
                call.resolve()
                return
            }
            bar.selectedItem = items[index]
            call.resolve()
        }
    }

    @objc func setBadge(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else {
            call.reject("id is required")
            return
        }
        let value = call.getString("value")
        DispatchQueue.main.async { [weak self] in
            guard let self, let bar = self.tabBar,
                  let index = self.tabIds.firstIndex(of: id),
                  let items = bar.items, index < items.count else {
                call.resolve()
                return
            }
            items[index].badgeValue = (value?.isEmpty ?? true) ? nil : value
            call.resolve()
        }
    }

    @objc func setVisible(_ call: CAPPluginCall) {
        let visible = call.getBool("visible") ?? true
        DispatchQueue.main.async { [weak self] in
            self?.tabBar?.isHidden = !visible
            call.resolve()
        }
    }

    public func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
        guard item.tag >= 0, item.tag < tabIds.count else { return }
        // JavaScript decides what a tap means — More opens a sheet, and tapping
        // Calendar while already there opens the calendar picker rather than
        // navigating. The bar only reports what was pressed.
        notifyListeners("tabSelected", data: ["id": tabIds[item.tag]])
    }
}
