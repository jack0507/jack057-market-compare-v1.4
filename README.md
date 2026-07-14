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

- Ticker and exchange/type
- Live or most recent price
- RSI
- MACD line, signal, and histogram
- Relative volume
- Rolling VWAP
- CR (Current Ratio / Ratio Corriente) from Finviz snapshot data
- Support levels
- 20/50/200 day moving averages
- Earnings: last reported event from Finviz plus the next event or next-quarter estimate; when Finviz does not publish the next date, the app fills the date from Nasdaq Calendar

The server uses the public Finviz quote page as the primary source. It parses the Finviz snapshot table, the embedded OHLCV chart data, and chart events, then calculates derived indicators from that Finviz price history when Finviz does not expose a table value directly.
