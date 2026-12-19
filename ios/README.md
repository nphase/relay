# Relay for iPhone · 0.1

Native SwiftUI client for iOS 17 and later. No third-party iOS packages. The included artwork and sample board come from Relay. The PNG design study illustrates the intended interface and is not a simulator capture.

## Run on a Mac

1. Open Relay.xcodeproj with Xcode 16 or newer. Select the Relay scheme and an iPhone simulator with iOS 17 or newer. Press Command-R.
2. Select **Explore a sample workspace**. Sample changes persist on this device. Use Account → Reset sample data to restore the initial board. The sample never sends email or uploads files.
3. For a physical phone, choose your Apple development team in Signing & Capabilities and replace the provisional bundle ID com.relayboard.ios with your own unique identifier. Select your phone and run.

## Connect a server

Enter the canonical HTTPS origin of a trusted Relay 2 deployment and your email. The origin must not include /api or /mcp. Enter the eight-digit code sent to your email. The production server has not yet been deployed to GCP. The private demo preview uses different authentication and should not be used as the mobile server.

Session credentials are stored in the iOS Keychain with device-only, unlocked access. The server address is saved for convenience. File previews use temporary, protected storage. Project content from connected accounts stays in memory except for attachments opened in Quick Look. Connected mode needs a network connection. There is no offline write queue. Live updates use /live with periodic recovery reads. The app preserves an open draft and prompts before replacing it after a version conflict.

## First walkthrough

- Use Projects to switch workspaces and projects. My tasks includes your assigned cards across accessible projects.
- Swipe the board or tap a stack. Use the board menu or scroll to the end of the stack row for Add stack. Long-press a card to move it. Stack creation requires Admin.
- Pull to refresh. Search titles, notes, specifications and file names. Use the board menu to filter by team or assignee.
- Open a card to edit its requirements, acceptance criteria, HTTPS reference, checklist, assignment, due date and notes. Save changes before posting a comment or archiving.
- In connected mode attach files from the Files picker. Tap an existing file to preview it. Admins can send and cancel invitations from Board options. Recipients can accept or decline in Account.

## Verification and release

Run bash Checks/mac.sh on macOS for an unsigned simulator build and model checks. The Linux environment used to prepare this source cannot run Xcode, SwiftUI, Keychain, Quick Look or an iPhone simulator. These need Mac and device verification. No IPA was signed or distributed. Review privacy disclosures, provision a production bundle ID, verify the live environment, and complete App Store requirements including account deletion before distribution.

The shared Swift client and model checks ran with Swift 6.1 in Swift 5 compatibility mode. For the integration fixture, place this folder at ios/ under the Relay server source with Node dependencies installed. On Linux with Docker, Node 24 and OpenSSL run bash Checks/verify.sh. This test parses app syntax, compiles the model and network layers, then exercises the client against Relay's in-memory Node server over HTTPS in an isolated container. A temporary certificate and synthetic mailbox stay local. Apple-only UI and WebSocket code are outside this Linux test.
