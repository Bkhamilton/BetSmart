# Profile Tab - Screens Documentation

This document provides an overview of the screens available in the Profile tab of the Sports Bet Tracking app. Each screen is designed to manage specific aspects of the user's profile and preferences.

---

## 1. **Profile Page**

### **File Path**: `app/(tabs)/profile/profilePage.tsx`

### **Purpose**:

The `ProfilePage` screen serves as the main hub for account information, history
sync status, active sportsbooks, and preferences. BetSmart records bets placed
elsewhere; Profile must not reward wagering activity or outcomes.

### **Key Features**:

-   **Profile Information**: Displays the user's main profile details.
-   **User Favorites**: Frequency-based cards inferred from recorded bets, including Top Player.
-   **Active Bookies**: Shows the user's active bookies and allows adding or removing bookies.
-   **Betting Preferences**: Displays and manages the user's betting preferences.
-   **History Sync**: Displays sync status and recovery actions for signed-in users.
-   **Bankroll Management**: Provides tools for managing the user's bankroll.

### Audit for issue #51 (November 30, 2026)

**Initial scope:** remove achievements only; retain all other sections and
document findings, as selected by the owner. The achievements component and its
static sample data were used only by Profile and have been removed. No database
table, migration, or navigation route was dedicated to achievements, so no user
history or schema changes are needed.

**Follow-up implemented:** correct privacy disclosures, replace winning-payout
statistics with all-time net profit, and add bankroll preference setup guidance.
Other audit findings remain open as noted below.

The broader audit is not fully implemented. In particular, existing placeholder
content and incomplete controls below remain follow-ups, not completed features.

| Section | Disposition | Finding / follow-up |
| --- | --- | --- |
| Achievements | Removed | Static badges rewarded wins, losses, long odds, and streaks. Do not replace them with wagering milestones or challenges. |
| Profile details / Edit Profile | Keep | Account name, username, profile editing, and the settings shortcut have account utility. Email/password changes use Supabase Auth; live account-flow verification remains under #1. |
| Header statistics | Updated | "Total Bets" still counts unique recorded slips, including open slips and parlays as one slip each. "Net Profit" now uses the shared Data profit calculation across all recorded dates: winning payout minus winning stake, less losing stakes; pending and push/refund outcomes contribute zero. Deposits/withdrawals are not profit. Refreshes on history-sync revision and local mutation trigger; account changes discard stale requests. Read failures show a retry action rather than a false zero. |
| Favorites | Keep; updated | The owner confirmed that frequency-inferred favorites are intentional, not saved preferences. Top Player now counts distinct recorded slips involving each named player, so several legs on one slip count once for that player. It reads historical target snapshots first and legacy market/target references when snapshots are absent; no current roster is required. Highest-count ties are ordered randomly on each data refresh, not on unrelated renders. Without player bets, the card says "No player bets yet". Other favorite calculations remain unchanged. |
| Active Bookies | Keep; complete controls later | Selected sportsbooks and balances serve account management, not connected sportsbook authentication. "Edit" is offered without a handler. Profile's deletion handler skips negative balances and logs instead of resolving the action. Coordinate fixes with #52 / PR #60 rather than changing association or ledger semantics here. |
| Betting Preferences | Keep; remove demo fallback later | Editing is linked, but initial display state contains example bankroll/league/unit values. Render only the active account's preferences with explicit loading/empty states. Review "Safe" risk labels, which are not a guarantee of safety. Coordinate with Phase 5 preference restore. |
| Bankroll Management | Updated | Missing, zero, or invalid bankroll shows "Total Bankroll / Not set", a hollow allocation track, and concise setup guidance with an Edit Preferences shortcut for signed-in users. The empty track has no balance, percentages, or allocation segments and is announced as unavailable to screen readers; signed-out users retain sign-in guidance without the shortcut. It reuses the configured graph's dimensions and theme colors, with a readable neutral outline to distinguish missing setup from an unallocated balance. A positive configured bankroll shows allocation from current preferences directly. Missing balances are tolerated; out-of-range balances show a warning instead of an invalid chart. This remains a tracking summary, not an enforced spending limit. Ledger semantics remain with Phase 5. |
| History Sync Status | Updated | Compact signed-in-only status and manual Sync action. Sync is disabled while unavailable or already syncing; status text and color indicate the result. History-only scope and history/notice warnings remain visible. Reconcile the scope with Phase 5 by PR #60. |
| Pull to refresh | Remove or implement later | The current control only logs, with `refreshing` fixed to false; it does not refresh Profile. |
| Settings | Keep separate | Appearance, authentication, and app settings belong here rather than adding duplicate Profile controls. Settings already owns Help/About and privacy navigation. |

#### Account states and release follow-ups

- The tab layout protects signed-out routes, but Profile is not independently
  guest-safe: the sportsbook section assumes a non-null balance array.
  Favorites now guards signed-out users, drops stale account requests, refreshes
  on sync/local mutation triggers, and reports read failures with retry.
  Bankroll now handles missing preferences and balances. Review account-switch
  transitions before exposing a guest Profile. This removal does not change
  authentication, onboarding, account switching, or sync behavior.
- No-data states still need follow-up in Betting Preferences to avoid example
  preferences. Favorites now explains that it uses recorded bets without prompting
  users to place more bets. Bankroll setup no longer divides by zero.
- Settings' "Clear User Data" is currently a stub, not secure account deletion.
  Account deletion/export and pending-sync handling remain release work under
  #1 / #52; do not describe the existing control as deleting a Supabase account.
- Privacy Settings and the root privacy policy now disclose Supabase account/
  history storage, SQLite offline data, current local-only balances/transactions/
  preferences, location permission/geocoding, and incomplete deletion/export/
  consent controls. These describe current main, not pending PR #60: update the
  local-only entity disclosure when Phase 5 ships. Consent, retention/deletion
  procedures, and privacy review remain release work under #18 / #1 / #52.
- Issue #9 (Achievement/Badge List) conflicts with the approved non-gamified
  direction. Recommended disposition: close as not planned. No GitHub issue
  state is changed by this code update.
- Automated removal regression coverage checks that Profile retains its other
  sections and their callbacks without rendering achievements. Native-device
  layout, guest transitions, and account deletion were not validated by that test.
- Follow-up tests cover all-time SQLite profit (including old history, losses,
  refunds, pending slips, and owner isolation), header refresh/stale results/
  retries, bankroll setup and allocation transitions, and privacy-modal controls.
  Cash-out/partial settlement are not newly implemented by these changes.
- Player identity currently uses the stored target name because targets are
  game-specific and lack a durable roster-player relationship. Identical names
  are grouped together; spelling/name changes can remain separate. A stronger
  player-identity mapping would require separate schema work.

---

## 2. **Settings**

### **File Path**: `app/(tabs)/profile/settings.js`

### **Purpose**:

The `Settings` screen allows users to manage their account settings, privacy preferences, and app-related options.

### **Key Features**:

-   **Account Management**: Provides sign-in/sign-out and clear-data controls; secure account deletion is not implemented here.
-   **Appearance**: Device-local Use Default and Dark Mode switches.
-   **Privacy Settings**: Opens scrollable current-data disclosures and the privacy-policy link; consent controls remain separate release work.
-   **Help and About**: Displays help and about modals for app support and information.
-   **Support Options**: Encourages users to support the app by leaving reviews or feedback.

---

## 3. **Edit Profile**

### **File Path**: `app/(tabs)/profile/editProfile.js`

### **Purpose**:

The `EditProfile` screen allows users to update their profile information, including changing their password.

### **Key Features**:

-   **Profile Editing**: Enables users to modify their profile details.
-   **Password Management**: Allows users to change their account password.

---

## 4. **Bet History**

### **File Path**: `app/(tabs)/profile/betHistory.js`

### **Purpose**:

The `BetHistory` screen displays a list of the user's past bets, categorized by type.

### **Key Features**:

-   **Bet Slip List**: Shows a detailed list of the user's bet slips.
-   **Filter by Type**: Allows users to filter bet slips by type (e.g., active, settled).

---

## 5. **Transaction History**

### **File Path**: `app/(tabs)/profile/transactionHistory.js`

### **Purpose**:

The `TransactionHistory` screen provides a detailed view of the user's financial transactions related to betting.

### **Key Features**:

-   **Transaction List**: Displays a list of all transactions, including deposits, withdrawals, and bets.
-   **Header Information**: Provides a summary of the user's transaction history.

---

## 6. **Bet Preferences**

### **File Path**: `app/(tabs)/profile/betPreferences.js`

### **Purpose**:

The `BetPreferences` screen allows users to customize their betting preferences, such as preferred leagues and bet types.

### **Key Features**:

-   **Preference Editing**: Enables users to update their betting preferences.
-   **Integration with User Context**: Saves preferences to the user's profile.

---

## 7. **Profile Layout**

### **File Path**: `app/(tabs)/profile/_layout.js`

### **Purpose**:

The `ProfileLayout` file defines the navigation structure for the Profile tab, linking all the screens together.

### **Key Features**:

-   **Screen Navigation**: Configures navigation between screens like `profilePage`, `settings`, `editProfile`, and others.
-   **Custom Animations**: Adds custom animations for screen transitions.

---

## General Notes

-   **Navigation**: Each screen is linked through the `ProfileLayout` file, ensuring smooth transitions between screens.
-   **Context Integration**: Screens like `settings` and `betPreferences` rely on context providers (e.g., `UserContext`) for state management.
-   **Modularity**: Each screen is designed to handle a specific aspect of the user's profile, ensuring a clean and organized user experience.

For further details, refer to the respective screen files.
