# Privacy Policy

Last updated: November 30, 2026

## What BetSmarter Does

BetSmarter is a tracker for bets you have already placed at external sportsbooks.
It is not a sportsbook and does not require your sportsbook login credentials.

## Accounts and Cloud Storage

Supabase Auth processes account registration, email/password authentication,
verification and recovery requests, and sessions. Account information includes
your email address, name and username. Profile information is stored in Supabase
Postgres under your authenticated account identity.

Supported recorded betting history is synchronized to Supabase, including bet
slips, participant bets, legs, results, and historical details such as sportsbook,
odds, stakes and payouts. SQLite on your device remains the offline working copy.
Changes made offline can remain queued until synchronization succeeds. A record
saved locally is not necessarily backed up in the cloud yet.

The current release does not synchronize sportsbook balances, transactions, or
betting preferences. These remain local to the device. Appearance settings are
also device-local. This disclosure describes the current release, not pending
private-account synchronization changes.

## Local Storage and Security

Local storage includes recorded history, preferences, balances and account
metadata needed for offline use. Native authentication sessions use Expo
SecureStore; web sessions use browser storage. Account data in SQLite is not
made encrypted merely by using SecureStore for session tokens.

Use a device passcode and keep your operating system up to date. Signing out
does not delete your Supabase account or cloud history and is not a data-erasure
request. Local account records can remain for offline use and pending changes.

## Location Permission

The app requests foreground location permission to check your state against its
supported betting-state list. With permission, Expo Location obtains your current
position and uses the platform's reverse-geocoding service to identify your
state. Platform services may process location as part of this request. The
current check does not upload coordinates to the private history sync service.
You can change permission in your device settings. The check is not a guarantee
of legal eligibility.

## Service Providers and Network Requests

Your information does not remain exclusively on your device. Supabase provides
authentication, private cloud storage and shared sports reference data. Network
requests also expose connection information, such as your IP address, to the
receiving service. Sports-data and image requests can contact external providers.
Opening the privacy-policy link contacts GitHub. Providers handle requests under
their own applicable policies.

## Analytics and Notifications

Betting statistics and insights are calculated from your recorded data locally.
There is currently no dedicated app-usage analytics integration or push
notification service. This does not mean that infrastructure providers process
no connection or operational data.

## Data Controls and Current Limitations

Secure self-service cloud account deletion, a complete data export, and a
dedicated data-collection consent flow are not yet implemented. Existing
clear-data controls must not be interpreted as deleting your Supabase account or
all cloud copies. These remain release requirements under issues #1, #18 and #52.
Updating this disclosure does not itself implement consent.

Retention periods, cloud backup retention, and deletion procedures still need
to be finalized before release; this policy does not promise immediate erasure
or a particular backup schedule. Unsynchronized local-only data may be lost if
the app is removed or device storage is cleared.

## Changes and Contact

Updates to this policy will be reflected in the date above. For privacy
questions or requests, contact hamiltondevstudio@gmail.com.
