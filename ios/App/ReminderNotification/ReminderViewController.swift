import SwiftUI
import UIKit
import UserNotifications
import UserNotificationsUI

final class ReminderViewController: UIViewController, UNNotificationContentExtension {
    private var host: UIHostingController<AnyView>?

    func didReceive(_ notification: UNNotification) {
        let content = notification.request.content
        let data = content.userInfo["data"] as? [String: Any]
        let title = data?["title"] as? String ?? content.title
        let parser = ISO8601DateFormatter()
        let raw = data?["start_time"] as? String ?? ""
        let wholeSeconds = parser.date(from: raw)
        parser.formatOptions.insert(.withFractionalSeconds)
        let card: AnyView
        if let starts = wholeSeconds ?? parser.date(from: raw) {
            card = AnyView(TimelineView(.explicit([Date(), starts].sorted())) { timeline in
                EventCountdownCard(title: title, starts: starts, began: notification.date,
                                   elapsed: timeline.date >= starts)
            })
        } else {
            card = AnyView(VStack(alignment: .leading) {
                Text(content.title).font(.headline)
                Text(content.body)
            }.padding())
        }
        if let host { host.rootView = card }
        else {
            let child = UIHostingController(rootView: card)
            addChild(child)
            view.addSubview(child.view)
            child.view.frame = view.bounds
            child.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            child.didMove(toParent: self)
            host = child
        }
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        guard let host, view.bounds.width > 0 else { return }
        let size = host.sizeThatFits(in: CGSize(width: view.bounds.width, height: .greatestFiniteMagnitude))
        if size.height != preferredContentSize.height {
            preferredContentSize = CGSize(width: view.bounds.width, height: size.height)
        }
    }
}
