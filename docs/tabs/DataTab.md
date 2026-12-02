# Data Tab Documentation

The Data Tab has a Summary view and an Analytics view. Both use the selected
timeframe and can be refreshed by pulling down. All includes the complete
recorded history, not just the past ten years.

The existing Summary displays net profit, won slips, win rate, ROI, and total
stake. Its win rate and ROI use all recorded slips and stake in the selected
period, including open slips; these definitions are not restricted to settled
wins and losses.

Analytics shows a cumulative net-profit chart and sportsbook, sport, and league
breakdowns. Dates refer to when slips were recorded, not settlement dates.
Winning profit is payout minus stake; losing profit is negative stake. Pending
and refunded slips contribute zero. A winning slip without a payout is flagged
and excluded from profit totals. Counts include all recorded slips, while the
wins/losses count excludes pending and refunded slips.
If a slip has multiple result rows, its most recently inserted result is used.

Each slip appears once per breakdown. Slips with multiple sports or leagues
are grouped separately, rather than assigning the full profit to every leg.
Missing category information is shown as Unknown. Historical snapshots take
precedence over current reference data. The chart displays up to the latest
30 dates with settled wins/losses; cumulative values include the entire
selected period.

## Components

### 1. **DataHeader**

-   Displays the header for the Data Tab.
-   Allows users to select a timeframe for filtering data.
-   Props:
    -   `selectTime`: Function to update the selected timeframe.
    -   `selectedTime`: The currently selected timeframe.

### 2. **AnalyticsDisplay**

-   Displays the original Summary metrics.
-   Props:
    -   `data`: The analytics data to be displayed.

### 3. **ScrollView**

-   Wraps the analytics display and enables scrolling.
-   Includes a refresh control for reloading data.

### 4. **DetailedAnalytics**

-   Displays the Analytics chart, readable daily values, and category breakdowns.
-   Shows loading, no-data, missing-payout, and retryable error states.

## Functionality

### State and Hooks

-   The `useHookData` custom hook provides the following:
    -   `selectTime`: Function to change the selected timeframe.
    -   `selectedTime`: The current timeframe selected by the user.
    -   `data`: The summary data to be displayed.
    -   `refreshData`: Function to refresh the summary data.

-   `useDataAnalytics` loads the detailed view and refreshes it when the
    timeframe, account, local changes, or history sync revision changes.

### Refresh Control

-   The `RefreshControl` component is used to enable pull-to-refresh functionality.
-   When triggered, it reloads the currently selected view.

## Future Enhancements

-   Add support for advanced filtering options.
-   Add further visualizations and breakdowns.
-   Provide export functionality for analytics data.
