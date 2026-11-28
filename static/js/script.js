const QUOTE_SUFFIXES = ["USDT", "FDUSD", "BUSD", "USDC", "USD"];

const els = {
    sideBadge: document.getElementById("side-badge"),
    symbolInput: document.getElementById("symbol-input"),
    leverageInput: document.getElementById("leverage-input"),
    liveIndicator: document.getElementById("live-indicator"),
    pnlUnit: document.getElementById("pnl-unit"),
    pnlValue: document.getElementById("pnl-value"),
    roiValue: document.getElementById("roi-value"),
    qtyInput: document.getElementById("qty-input"),
    marginInput: document.getElementById("margin-input"),
    marginUnit: document.querySelector(".margin-unit"),
    entryInput: document.getElementById("entry-input"),
    markPrice: document.getElementById("mark-price"),
    liqPrice: document.getElementById("liq-price"),
    statusLine: document.getElementById("status-line"),
    qtyUnit: document.querySelector(".qty-unit"),
    testnetOpenBtn: document.getElementById("testnet-open"),
    testnetCloseBtn: document.getElementById("testnet-close"),
    testnetStatus: document.getElementById("testnet-status"),
};

const state = {
    side: "long",
    markPrice: null,
    pollHandle: null,
    marginTouched: false,
    resetEntryOnNextFetch: false,
    lastPolledSymbol: null,
};

function baseAsset(symbol) {
    const upper = symbol.trim().toUpperCase();
    for (const suffix of QUOTE_SUFFIXES) {
        if (upper.endsWith(suffix) && upper.length > suffix.length) {
            return upper.slice(0, -suffix.length);
        }
    }
    return upper;
}

function quoteAsset(symbol) {
    const upper = symbol.trim().toUpperCase();
    for (const suffix of QUOTE_SUFFIXES) {
        if (upper.endsWith(suffix) && upper.length > suffix.length) {
            return suffix;
        }
    }
    return "USDT";
}

function formatNumber(value, decimals) {
    if (!Number.isFinite(value)) return "—";
    return value.toLocaleString("en-US", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
    });
}

function priceDecimals(price) {
    if (!Number.isFinite(price) || price === 0) return 2;
    if (price >= 1000) return 2;
    if (price >= 1) return 3;
    return 6;
}

function coinDecimals(value) {
    if (!Number.isFinite(value) || value === 0) return 4;
    if (value >= 100) return 2;
    if (value >= 1) return 4;
    return 6;
}

function setSign(el, value) {
    el.classList.remove("positive", "negative", "neutral");
    if (value > 0) el.classList.add("positive");
    else if (value < 0) el.classList.add("negative");
    else el.classList.add("neutral");
}

function recalculate() {
    const entry = parseFloat(els.entryInput.value);
    const qty = parseFloat(els.qtyInput.value);
    const leverage = parseFloat(els.leverageInput.value);
    const mark = state.markPrice;

    const base = baseAsset(els.symbolInput.value);
    const quote = quoteAsset(els.symbolInput.value);
    els.qtyUnit.textContent = base || "—";
    els.pnlUnit.textContent = quote || "—";
    els.marginUnit.textContent = quote || "—";

    if (Number.isFinite(mark)) {
        els.markPrice.textContent = formatNumber(mark, priceDecimals(mark));
    } else {
        els.markPrice.textContent = "—";
    }

    // Margin auto-follows quantity/entry/leverage until the user edits it by hand.
    if (!state.marginTouched && Number.isFinite(entry) && Number.isFinite(qty) && Number.isFinite(leverage) && leverage > 0) {
        const autoMargin = (qty * entry) / leverage;
        els.marginInput.value = autoMargin.toFixed(coinDecimals(autoMargin));
    }
    const margin = parseFloat(els.marginInput.value);

    if (!Number.isFinite(entry) || !Number.isFinite(qty) || !Number.isFinite(mark)) {
        els.pnlValue.textContent = "—";
        els.roiValue.textContent = "—";
        els.liqPrice.textContent = "—";
        return;
    }

    const direction = state.side === "long" ? 1 : -1;
    const pnl = (mark - entry) * qty * direction;
    els.pnlValue.textContent = formatNumber(pnl, coinDecimals(Math.abs(pnl)));
    setSign(els.pnlValue, pnl);

    if (Number.isFinite(margin) && margin > 0) {
        const roi = (pnl / margin) * 100;
        els.roiValue.textContent = `${formatNumber(roi, 2)}%`;
        setSign(els.roiValue, roi);
    } else {
        els.roiValue.textContent = "—";
        els.roiValue.classList.remove("positive", "negative", "neutral");
    }

    // Isolated margin: liquidates once the unrealized loss consumes the allocated margin.
    if (Number.isFinite(margin) && margin > 0 && qty > 0) {
        const distance = margin / qty;
        const liq = state.side === "long" ? entry - distance : entry + distance;
        els.liqPrice.textContent = formatNumber(Math.max(liq, 0), priceDecimals(liq));
    } else {
        els.liqPrice.textContent = "—";
    }
}

function setStatus(message, isError = false) {
    els.statusLine.textContent = message;
    els.statusLine.style.color = isError ? "var(--red)" : "var(--text-dim)";
}

async function fetchMarkPrice() {
    const symbol = els.symbolInput.value.trim().toUpperCase();
    if (!symbol) return;
    try {
        const response = await fetch(`/api/price?symbol=${encodeURIComponent(symbol)}`);
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.error || "error desconocido");
        }
        state.markPrice = data.price;
        els.liveIndicator.textContent = "● en vivo";
        els.liveIndicator.style.color = "var(--green)";
        setStatus(`Última actualización: ${new Date().toLocaleTimeString("es-AR")}`);

        if (state.resetEntryOnNextFetch) {
            els.entryInput.value = state.markPrice.toFixed(priceDecimals(state.markPrice));
            state.marginTouched = false;
            state.resetEntryOnNextFetch = false;
        }
    } catch (err) {
        state.markPrice = null;
        els.liveIndicator.textContent = "● sin datos";
        els.liveIndicator.style.color = "var(--red)";
        setStatus(`No se pudo obtener el precio de ${symbol}: ${err.message}`, true);
    }
    recalculate();
}

function restartPolling() {
    if (state.pollHandle) clearInterval(state.pollHandle);
    fetchMarkPrice();
    state.pollHandle = setInterval(fetchMarkPrice, 5000);
}

function handleSymbolCommit() {
    const symbol = els.symbolInput.value.trim().toUpperCase();
    if (!symbol || symbol === state.lastPolledSymbol) return;
    state.lastPolledSymbol = symbol;
    state.resetEntryOnNextFetch = true;
    restartPolling();
}

els.sideBadge.addEventListener("click", () => {
    state.side = state.side === "long" ? "short" : "long";
    els.sideBadge.textContent = state.side === "long" ? "B" : "S";
    els.sideBadge.classList.toggle("short", state.side === "short");
    recalculate();
});

els.symbolInput.addEventListener("change", handleSymbolCommit);
els.symbolInput.addEventListener("blur", handleSymbolCommit);

els.marginInput.addEventListener("input", () => {
    state.marginTouched = true;
    recalculate();
});

[els.leverageInput, els.qtyInput, els.entryInput].forEach((el) => {
    el.addEventListener("input", recalculate);
});

function setTestnetStatus(message, isError = false) {
    els.testnetStatus.textContent = message;
    els.testnetStatus.style.color = isError ? "var(--red)" : "var(--green)";
}

function setTestnetButtonsDisabled(disabled) {
    els.testnetOpenBtn.disabled = disabled;
    els.testnetCloseBtn.disabled = disabled;
}

els.testnetOpenBtn.addEventListener("click", async () => {
    const symbol = els.symbolInput.value.trim().toUpperCase();
    const quantity = parseFloat(els.qtyInput.value);
    const leverage = parseFloat(els.leverageInput.value);
    const side = state.side === "long" ? "BUY" : "SELL";

    if (!symbol || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(leverage) || leverage <= 0) {
        setTestnetStatus("Revisá símbolo, cantidad y apalancamiento antes de abrir.", true);
        return;
    }

    setTestnetButtonsDisabled(true);
    setTestnetStatus("Enviando orden al testnet…");
    try {
        const response = await fetch("/api/testnet/open", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ symbol, side, quantity, leverage }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "error desconocido");
        setTestnetStatus(`Orden ejecutada: ${side} ${data.quantity_sent} ${symbol} (orderId ${data.order.orderId})`);
    } catch (err) {
        setTestnetStatus(`No se pudo abrir: ${err.message}`, true);
    } finally {
        setTestnetButtonsDisabled(false);
    }
});

els.testnetCloseBtn.addEventListener("click", async () => {
    const symbol = els.symbolInput.value.trim().toUpperCase();
    if (!symbol) return;

    setTestnetButtonsDisabled(true);
    setTestnetStatus("Cerrando posición en el testnet…");
    try {
        const response = await fetch("/api/testnet/close", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ symbol }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "error desconocido");
        setTestnetStatus(`Posición cerrada (orderId ${data.order.orderId})`);
    } catch (err) {
        setTestnetStatus(`No se pudo cerrar: ${err.message}`, true);
    } finally {
        setTestnetButtonsDisabled(false);
    }
});

state.lastPolledSymbol = els.symbolInput.value.trim().toUpperCase();
restartPolling();
