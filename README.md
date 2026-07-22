# Market Compare

A small real-time stock and ETF comparison app.

## V1.4 controls

- Click column headers to sort ascending or descending.
- Drag rows by the grip next to each ticker to save a manual order.
- Dragging a row clears the active sort and keeps your custom order.

## Run

```bash
npm start
```

Then open `http://localhost:4174`.

To run it on the same port used during local testing:

```bash
PORT=4176 npm start
```

Then open `http://localhost:4176`.

## What it shows

- Stacked ticker, exchange/type, market state, and live or most recent price
- Finviz investment stack: Investment Score, PEG, Forward PE, Revenue Growth, EPS Growth, ROIC/ROI, Gross Margin, Operating Margin, and Debt/Equity
- RSI
- MACD line, signal, and histogram
- Relative volume
- Rolling VWAP
- CR (Current Ratio / Ratio Corriente) from Finviz snapshot data
- Support levels
- 20/50/200 day moving averages
- Earnings: last reported event from Finviz plus the next event or next-quarter estimate; when Finviz does not publish the next date, the app fills the date from Nasdaq Calendar

## Investment rating rules

- Metric colors use absolute thresholds, not relative rankings.
- PEG: below 0.50 dark green; 0.50 to 0.80 green; 0.80 to 1.20 yellow; 1.20 to 2.00 orange; above 2.00 red.
- Forward PE: below 15 dark green; 15 to 22 green; 22 to 30 yellow; 30 to 40 orange; above 40 red. If PEG is below 0.60, higher Forward PE is not penalized below green.
- Revenue Growth: above 25% dark green; 15% to 25% green; 8% to 15% yellow; 0% to 8% orange; below 0% red.
- EPS Growth: above 30% dark green; 20% to 30% green; 10% to 20% yellow; 0% to 10% orange; below 0% red.
- ROIC: above 30% dark green; 20% to 30% green; 10% to 20% yellow; 5% to 10% orange; below 5% red.
- Gross Margin: above 60% dark green; 45% to 60% green; 30% to 45% yellow; 15% to 30% orange; below 15% red.
- Operating Margin: above 30% dark green; 20% to 30% green; 10% to 20% yellow; 5% to 10% orange; below 5% red.
- Debt/Equity: below 0.20 dark green; 0.20 to 0.50 green; 0.50 to 1.00 yellow; 1.00 to 2.00 orange; above 2.00 red.
- Investment Score weights: PEG 20%, Forward PE 10%, Revenue Growth 15%, EPS Growth 15%, ROIC 10%, Gross Margin 10%, Operating Margin 10%, Debt/Equity 5%, Current Ratio 5%.
- Score display: 90 to 100 Strong Buy Candidate; 80 to 89 High Quality; 70 to 79 Good; 60 to 69 Watchlist; below 60 Avoid / Needs Further Research.

## Current Ratio color rules

- 1.50 to 3.00 is dark green: Excellent.
- 1.20 to 1.49 is green: Healthy.
- 1.00 to 1.19 is yellow: Acceptable.
- 0.80 to 0.99 is orange: Weak Liquidity.
- Below 0.80 is red: High Liquidity Risk.
- Above 4.00 is yellow: May indicate inefficient capital allocation.
- CR is a low-impact input, 5% of the Investment Score.

## RSI timing rules

- Below 30 is dark green: Strong Buy Opportunity.
- 30 to 40 is green: Good Entry.
- 40 to 60 is yellow: Neutral.
- 60 to 70 is orange: Becoming Extended.
- Above 70 is red: Overbought.
- RSI evaluates price momentum only and should not affect the company's Investment Quality Score.
- RSI is used exclusively for entry timing; oversold does not guarantee reversal, and overbought does not automatically mean sell.

## RVOL timing rules

- Above 2.00 is dark green: Exceptional Buying Interest.
- 1.50 to 2.00 is green: Strong Interest.
- 0.80 to 1.49 is yellow: Normal Activity.
- 0.50 to 0.79 is orange: Low Activity.
- Below 0.50 is red: Very Low Interest.
- RVOL measures market participation and should only influence the Entry Timing Score.
- RVOL should never reduce the Investment Quality Score.

The server uses the public Finviz quote page as the primary source. It parses the Finviz snapshot table, the embedded OHLCV chart data, and chart events, then calculates derived indicators from that Finviz price history when Finviz does not expose a table value directly.
