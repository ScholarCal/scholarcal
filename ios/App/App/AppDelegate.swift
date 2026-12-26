import UIKit
import UserNotifications
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let center = UNUserNotificationCenter.current()
        let reminder = UNNotificationCategory(identifier: "SCHOLARCAL_EVENT_REMINDER", actions: [],
                                              intentIdentifiers: [], options: [])
        // DEV-036: an agent asks before a step that needs the owner's yes. Both
        // buttons need the phone unlocked and open ScholarCal, which sends the
        // answer with the owner's own sign-in.
        let approve = UNNotificationAction(identifier: "APPROVE", title: "Approve",
                                           options: [.authenticationRequired, .foreground])
        let decline = UNNotificationAction(identifier: "DECLINE", title: "Decline",
                                           options: [.authenticationRequired, .foreground, .destructive])
        let approval = UNNotificationCategory(identifier: "SCHOLARCAL_APPROVAL", actions: [approve, decline],
                                              intentIdentifiers: [], options: [])
        let acceptContract = UNNotificationAction(identifier: "CONTRACT_ACCEPT", title: "Accept",
                                                   options: [.authenticationRequired, .foreground])
        let declineContract = UNNotificationAction(identifier: "CONTRACT_DECLINE", title: "Decline",
                                                    options: [.authenticationRequired, .foreground, .destructive])
        let modifyContract = UNNotificationAction(identifier: "CONTRACT_MODIFY", title: "Modify",
                                                  options: [.authenticationRequired, .foreground])
        let contract = UNNotificationCategory(identifier: "SCHOLARCAL_CONTRACT",
                                              actions: [acceptContract, declineContract, modifyContract],
                                              intentIdentifiers: [], options: [])
        let acceptMeeting = UNNotificationAction(identifier: "MEETING_ACCEPT", title: "Accept",
                                                 options: [.authenticationRequired, .foreground])
        let declineMeeting = UNNotificationAction(identifier: "MEETING_DECLINE", title: "Decline",
                                                  options: [.authenticationRequired, .foreground, .destructive])
        let suggest = UNNotificationAction(identifier: "MEETING_RESCHEDULE", title: "Reschedule",
                                           options: [.authenticationRequired, .foreground])
        let proposal = UNNotificationCategory(identifier: "SCHOLARCAL_PROPOSAL",
                                             actions: [acceptMeeting, declineMeeting, suggest],
                                             intentIdentifiers: [], options: [])
        let acceptEvent = UNNotificationAction(identifier: "EVENT_ACCEPT", title: "Accept",
                                               options: [.authenticationRequired, .foreground])
        let declineEvent = UNNotificationAction(identifier: "EVENT_DECLINE", title: "Decline",
                                                options: [.authenticationRequired, .foreground, .destructive])
        let rescheduleEvent = UNNotificationAction(identifier: "EVENT_RESCHEDULE", title: "Reschedule",
                                                   options: [.authenticationRequired, .foreground])
        let eventInvitation = UNNotificationCategory(identifier: "SCHOLARCAL_EVENT_INVITATION",
                                                     actions: [acceptEvent, declineEvent, rescheduleEvent],
                                                     intentIdentifiers: [], options: [])
        let acceptContact = UNNotificationAction(identifier: "CONTACT_ACCEPT", title: "Accept",
                                                 options: [.authenticationRequired, .foreground])
        let declineContact = UNNotificationAction(identifier: "CONTACT_DECLINE", title: "Decline",
                                                  options: [.authenticationRequired, .foreground, .destructive])
        let contactRequest = UNNotificationCategory(identifier: "SCHOLARCAL_CONTACT_REQUEST",
                                                    actions: [acceptContact, declineContact],
                                                    intentIdentifiers: [], options: [])
        center.getNotificationCategories { categories in
            var updated = categories
            updated.update(with: reminder)
            updated.update(with: approval)
            updated.update(with: contract)
            updated.update(with: proposal)
            updated.update(with: eventInvitation)
            updated.update(with: contactRequest)
            center.setNotificationCategories(updated)
        }
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

}
