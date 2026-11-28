from flask import Flask, jsonify, render_template, request
import math
import os

import requests
from dotenv import load_dotenv
from binance.client import Client
from binance.exceptions import BinanceAPIException

load_dotenv()

app = Flask(__name__)

BINANCE_TICKER_URL = "https://api.binance.com/api/v3/ticker/price"

TESTNET_API_KEY = os.environ.get("BINANCE_TESTNET_API_KEY")
TESTNET_API_SECRET = os.environ.get("BINANCE_TESTNET_API_SECRET")

_futures_client = None
_symbol_filters_cache = {}


def get_futures_client():
    global _futures_client
    if not TESTNET_API_KEY or not TESTNET_API_SECRET:
        raise RuntimeError(
            "Faltan BINANCE_TESTNET_API_KEY / BINANCE_TESTNET_API_SECRET en el .env"
        )
    if _futures_client is None:
        _futures_client = Client(TESTNET_API_KEY, TESTNET_API_SECRET, testnet=True)
    return _futures_client


def get_symbol_filters(client, symbol):
    """Fetch (and cache) the quantity step size / precision Binance expects for a symbol."""
    if symbol not in _symbol_filters_cache:
        info = client.futures_exchange_info()
        for s in info["symbols"]:
            if s["symbol"] == symbol:
                lot_filter = next(f for f in s["filters"] if f["filterType"] == "LOT_SIZE")
                _symbol_filters_cache[s["symbol"]] = {
                    "stepSize": float(lot_filter["stepSize"]),
                    "quantityPrecision": s["quantityPrecision"],
                }
        if symbol not in _symbol_filters_cache:
            raise ValueError(f"Símbolo {symbol} no encontrado en Binance Futures")
    return _symbol_filters_cache[symbol]


def round_quantity(client, symbol, quantity):
    filters = get_symbol_filters(client, symbol)
    step = filters["stepSize"]
    rounded = math.floor(quantity / step) * step
    return round(rounded, filters["quantityPrecision"])


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/price")
def price():
    """Proxy live spot price lookups to Binance so the browser avoids CORS issues."""
    symbol = request.args.get("symbol", "").strip().upper()
    if not symbol:
        return jsonify({"error": "missing symbol"}), 400

    try:
        response = requests.get(BINANCE_TICKER_URL, params={"symbol": symbol}, timeout=5)
    except requests.RequestException:
        return jsonify({"error": "upstream request failed"}), 502

    if response.status_code != 200:
        return jsonify({"error": "symbol not found"}), 404

    data = response.json()
    try:
        return jsonify({"symbol": data["symbol"], "price": float(data["price"])})
    except (KeyError, TypeError, ValueError):
        return jsonify({"error": "unexpected upstream response"}), 502


@app.route("/api/testnet/open", methods=["POST"])
def testnet_open():
    data = request.json or {}
    symbol = str(data.get("symbol", "")).strip().upper()
    side = str(data.get("side", "")).strip().upper()
    quantity = data.get("quantity")
    leverage = data.get("leverage")

    if not symbol or side not in ("BUY", "SELL") or not quantity or not leverage:
        return jsonify({"error": "faltan symbol, side (BUY/SELL), quantity o leverage"}), 400

    try:
        client = get_futures_client()
        qty = round_quantity(client, symbol, float(quantity))
        if qty <= 0:
            return jsonify({"error": "la cantidad es demasiado chica para este símbolo"}), 400

        try:
            client.futures_change_margin_type(symbol=symbol, marginType="ISOLATED")
        except BinanceAPIException as exc:
            if exc.code != -4046:  # -4046 = "No need to change margin type."
                raise

        client.futures_change_leverage(symbol=symbol, leverage=int(leverage))

        order = client.futures_create_order(
            symbol=symbol,
            side=side,
            type="MARKET",
            quantity=qty,
        )
        return jsonify({"status": "ok", "order": order, "quantity_sent": qty})
    except RuntimeError as exc:
        return jsonify({"error": str(exc)}), 400
    except BinanceAPIException as exc:
        return jsonify({"error": f"Binance: {exc.message}"}), 400
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/testnet/close", methods=["POST"])
def testnet_close():
    data = request.json or {}
    symbol = str(data.get("symbol", "")).strip().upper()
    if not symbol:
        return jsonify({"error": "falta symbol"}), 400

    try:
        client = get_futures_client()
        positions = client.futures_position_information(symbol=symbol)
        position = next((p for p in positions if float(p["positionAmt"]) != 0), None)
        if position is None:
            return jsonify({"error": f"no hay posición abierta en {symbol} en el testnet"}), 404

        position_amt = float(position["positionAmt"])
        close_side = "SELL" if position_amt > 0 else "BUY"

        order = client.futures_create_order(
            symbol=symbol,
            side=close_side,
            type="MARKET",
            quantity=abs(position_amt),
            reduceOnly=True,
        )
        return jsonify({"status": "ok", "order": order})
    except RuntimeError as exc:
        return jsonify({"error": str(exc)}), 400
    except BinanceAPIException as exc:
        return jsonify({"error": f"Binance: {exc.message}"}), 400
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/testnet/position")
def testnet_position():
    symbol = request.args.get("symbol", "").strip().upper()
    if not symbol:
        return jsonify({"error": "falta symbol"}), 400

    try:
        client = get_futures_client()
        positions = client.futures_position_information(symbol=symbol)
        position = next((p for p in positions if float(p["positionAmt"]) != 0), None)
        if position is None:
            return jsonify({"open": False})
        return jsonify({
            "open": True,
            "positionAmt": float(position["positionAmt"]),
            "entryPrice": float(position["entryPrice"]),
            "markPrice": float(position["markPrice"]),
            "unRealizedProfit": float(position["unRealizedProfit"]),
            "liquidationPrice": float(position["liquidationPrice"]),
            "leverage": int(position["leverage"]),
        })
    except RuntimeError as exc:
        return jsonify({"error": str(exc)}), 400
    except BinanceAPIException as exc:
        return jsonify({"error": f"Binance: {exc.message}"}), 400
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


if __name__ == "__main__":
    app.run(debug=True)
