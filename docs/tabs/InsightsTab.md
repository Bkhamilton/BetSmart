# Insights Tab Documentation

The Insights Tab provides users with actionable insights, performance analysis, and recommendations to improve their betting strategies. Below is an overview of its components and functionality.

## Components

### 1. **InsightHeader**

-   Displays the header for the Insights Tab.
-   Includes a button or action handler (`onPress`) for future functionality.

### 2. **InsightIntro**

-   Provides an introduction to the user's current streak and performance metrics.
-   Props:
    -   `streak`: The user's current streak data.

### 3. **BetAnalysis**

-   Shows a nine-card, swipeable preview of behavioral insight categories, independently of streak.
-   Every card is labeled as a sample; all values and observations are hardcoded, not derived from the user's history or preferences.
-   The parlay comparison splits the same total stake across its legs. The market movement timeline is illustrative only.
-   All nine cards are visible for review; selecting the most relevant insights and connecting real data are future work.

### 4. **TopBet**

-   Highlights the user's top-performing bet.
-   Props:
    -   `betSlip`: Data for the top bet.

### 5. **BankManagement**

-   Offers insights into the user's bank management strategies.
-   Props:
    -   `streak`: The user's current streak data.

### 6. **PreferenceAdherence**

-   Displays how well the user's betting aligns with their preferences.

## Insights Logic

### Actionable Insights

-   `getActionableInsights` reads the signed-in user's recorded slips from the last 90 days and creates up to three short messages. These are separate from the sample carousel.
-   Messages consider larger stakes and losses, winning records with a negative return, market and league performance, recent changes, and singles versus parlays. The 20-bet category and 10-bet period minimums and 5% category return thresholds are initial heuristics, not statistical guarantees.
-   The larger-stake rule compares the latest 30 days against 1.5 times the median stake from the previous 60 days; it requires at least 10 settled slips in each period and five larger stakes, with those stakes accounting for at least half and at most all of the net loss.
-   At most one outcome breakdown message is shown, alongside distinct stake, trend, or format messages according to priority. Within an equally ranked category, larger absolute net results rank first. Only the first three qualifying messages are shown.
-   Market and league messages only attribute profit to single-format slips with one participant and one leg. Unknown categories and unsupported odds are excluded from those breakdowns. Format comparisons require at least 10 settled slips per format; period comparisons require at least 10 per period.
-   Each slip uses its latest result. Pending bets and refunds are excluded; a missing or invalid stake or winning payout causes a visible, retryable error instead of a misleading result. Periods use the recorded slip date and rolling 24-hour days.
-   The page reloads on user, local history, and sync changes; account switches cannot display the prior user's messages.
-   Chasing-loss messages are not generated: placement and result timestamps are not yet reliable enough to establish that a loss was known before a subsequent bet.

### Rendering Insights

-   Insights are displayed as cards using the `renderInsightCard` function.
-   Each card includes:
    -   A message describing the insight.
    -   Styling for better readability.

## Lifecycle Hooks

### `useEffect` for Loading Insights

-   Fetches actionable insights on account, history, sync, and retry changes.

## Future Enhancements

-   Add behavioral analysis, learning opportunities, and comparative analysis sections.
-   Enhance the `InsightHeader` with additional functionality.

## Excluded Functions

The following functions are used for testing and debugging purposes and are not part of the production functionality:

-   `refreshPlayers`
-   `tempFunction`
