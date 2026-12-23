export type Receipt = {
  amount: string;
  date: string;
  currency: "RON" | "EUR" | "";
  merchant: string;
};

export function parseReceipt(text: string): Receipt {
  const lines = text.split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean);

  const normalize = (s: string) =>
    s.normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase();

  const totals: {
    value: string;
    rank: number;
  }[] = [];

  const dates: {
    value: string;
    rank: number;
  }[] = [];

  function money(s: string) {
    const matches = s.match(
      /(?<![\d.,-])(?:\d{1,3}(?:[ .,'\u00a0]\d{3})+|\d+)[.,]\d{2}(?![\d.,])/g
    ) || [];

    if (matches.length !== 1) return "";

    const value = Number(
      matches[0]
        .replace(/[ .,'\u00a0](?=\d{3}(?:\D|$))/g, "")
        .replace(",", ".")
    );

    return Number.isFinite(value) && value > 0
      ? value.toFixed(2)
      : "";
  }

  function uniqueBest(
    items: { value: string; rank: number }[]
  ) {
    if (!items.length) return "";

    const best = Math.max(...items.map(x => x.rank));

    const values = [...new Set(
      items.filter(x => x.rank === best)
        .map(x => x.value)
    )];

    return values.length === 1 ? values[0] : "";
  }

  lines.forEach((line, i) => {
    const s = normalize(line);

    const excluded =
      /SUB\s*TOTAL|TVA|IVA|VAT|TAX|DISCOUNT|DESCUENTO|REDUCERE|ARTICOLE|ITEMS|PRODUCTOS|AHORRO|REST|CHANGE|CAMBIO|CASH|NUMERAR|EFECTIVO|CARD|TARJETA|BONUS/
      .test(s.replace(/\bINCL\.?\s*(TVA|IVA|VAT)\b/g, ""));

    if (!excluded) {
      const strong =
        /\b(TOTAL\s+(DE\s+PLATA|A\s+PAGAR|GENERAL|DUE|PAYABLE)|GRAND\s+TOTAL|AMOUNT\s+DUE|IMPORTE\s+TOTAL|SUMA\s+DE\s+PLATA|DE\s+PLATA)\b/
        .test(s);

      if (strong || /^\s*TOTAL\b/.test(s)) {
        let value = money(s);

        if (
          !value &&
          !/\d/.test(s) &&
          /^(?:[€]|RON|EUR|LEI)?\s*[\d., ]+\s*(?:[€]|RON|EUR|LEI)?$/i
            .test(lines[i + 1] || "")
        ) {
          value = money(lines[i + 1]);
        }

        if (value) {
          totals.push({
            value,
            rank: strong ? 2 : 1,
          });
        }
      }
    }

    function rememberDate(
      y: number,
      m: number,
      d: number
    ) {
      if (y < 100) y += 2000;
      if (y < 2000 || y > 2099) return;

      const actual = new Date(Date.UTC(y, m - 1, d));

      if (
        actual.getUTCFullYear() !== y ||
        actual.getUTCMonth() !== m - 1 ||
        actual.getUTCDate() !== d
      ) return;

      dates.push({
        value: actual.toISOString().slice(0, 10),
        rank: /\b(DATA|DATE|FECHA)\b/.test(s) ? 2 : 1,
      });
    }

    for (const match of s.matchAll(
      /\b(20\d{2})[-./](\d{1,2})[-./](\d{1,2})\b/g
    )) {
      rememberDate(+match[1], +match[2], +match[3]);
    }

    for (const match of s.matchAll(
      /\b(\d{1,2})[-./](\d{1,2})[-./](\d{4}|\d{2})\b/g
    )) {
      rememberDate(+match[3], +match[2], +match[1]);
    }
  });

  const normalized = normalize(text);

  const ron = /\b(RON|LEI|LEU)\b/.test(normalized);
  const eur = /€|\b(EUR|EURO|EUROS)\b/.test(normalized);

  const merchant = lines.slice(0, 5).find(line =>
    /\p{L}{3}/u.test(line) &&
    !/BON FISCAL|RECEIPT|FACTURA|TICKET|CUI\b|CIF\b|NIF\b|VAT\b|DATA|DATE|FECHA|ADRESA|STRADA|TEL\b|WWW\.|HTTP|CASA|SERIE|NR\.|TOTAL/i
      .test(normalize(line)) &&
    !/\d{2,}/.test(line)
  ) || "";

  return {
    amount: uniqueBest(totals),
    date: uniqueBest(dates),
    currency: ron === eur ? "" : ron ? "RON" : "EUR",
    merchant: merchant.slice(0, 120),
  };
}