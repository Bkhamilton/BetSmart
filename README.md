# BetSmart

BetSmart is a sports bet tracking app that helps you keep track of your bets and analyze your betting performance. Whether you're a casual bettor or a seasoned pro, BetSmart provides the tools you need to stay organized and make informed betting decisions.

Created by Ben Hamilton

## App Structure

```markdown
app/
├── \_layout.tsx
├── tabs/
│ ├── \_layout.tsx
│ ├── home.tsx
│ ├── insights.tsx
│ ├── newBet/
│ │ ├── \_layout.tsx
│ │ ├── selectGame.tsx
│ │ └── betDetails.tsx
│ ├── data.tsx
│ ├── profile/
│ │ ├── \_layout.tsx
│ │ ├── profilePage.tsx
│ │ └── settings.tsx
```

## Features

- **Bet Tracking**: Easily record your bets, including the sport, event, bet type, stake, and outcome.
- **Statistics**: Get detailed statistics on your betting performance, including win/loss ratio, average stake, and total profit/loss.
- **Graphical Analysis**: Visualize your betting performance over time with interactive charts and graphs.
- **Notifications**: Receive notifications for upcoming events, bet outcomes, and important updates.
- **Customization**: Personalize your BetSmart experience by choosing your preferred theme and layout.

In Settings, Appearance follows the device by default. Turn off Use Default to
choose light or dark mode. The choice is stored on the device, not synced to
other devices or accounts.

## Development

Use a Node.js version supported by `package.json` (`engines.node`); `.nvmrc`
selects Node.js 26. Use npm for package management.

```sh
npm ci
npm start -- --clear
```

See [Development and operations](docs/Operations.md) for backend setup, market
and schedule refresh, deployment, and testing instructions.

## Contributing

Contributions are welcome! If you have any suggestions, bug reports, or feature requests, please open an issue or submit a pull request.

Contributions done by Kenneth Sullivan

## License

This project is licensed under the [MIT License](LICENSE).

## Contact

For any inquiries or support, please contact us at benkenhamilvan@gmail.com.
