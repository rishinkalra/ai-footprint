import Cocoa
import SafariServices
import WebKit

let extensionBundleIdentifier = "com.rishinkalra.aifootprint.Extension"

/// The app's only window: explains what AI Footprint does and how to turn it on in Safari.
class ViewController: NSViewController, WKNavigationDelegate, WKScriptMessageHandler {

    @IBOutlet var webView: WKWebView!

    override func viewDidLoad() {
        super.viewDidLoad()

        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        webView.configuration.userContentController.add(self, name: "controller")
        webView.loadFileURL(Bundle.main.url(forResource: "Main", withExtension: "html")!,
                            allowingReadAccessTo: Bundle.main.resourceURL!)

        // Refresh the on/off line when someone comes back from Safari Settings.
        NotificationCenter.default.addObserver(self, selector: #selector(refreshState),
                                               name: NSApplication.didBecomeActiveNotification, object: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        refreshState()
    }

    @objc func refreshState() {
        SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: extensionBundleIdentifier) { state, error in
            let enabled = (error == nil) ? state.map { $0.isEnabled ? "true" : "false" } : nil
            DispatchQueue.main.async {
                self.webView.evaluateJavaScript("show(\(enabled ?? "null"))")
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.body as? String == "open-settings" else { return }

        SFSafariApplication.showPreferencesForExtension(withIdentifier: extensionBundleIdentifier) { _ in
            DispatchQueue.main.async {
                NSApplication.shared.terminate(nil)
            }
        }
    }

}
