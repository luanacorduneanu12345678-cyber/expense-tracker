export type Receipt = {
  amount: string;
  date: string;
  currency: "RON" | "EUR" | "";
  merchant: string;
};

export function parseReceipt(text: string): Receipt {
  const lines = text.split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  const normalize = (s: string) => s.normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\bT[O0]T[A4]L\b/g, "TOTAL")
    .replace(/\bAM[O0]UNT\b/g, "AMOUNT");

  const normalized = normalize(text);

  const totals: {
    value: string;
    rank: number;
  }[] = [];

  const dates: {
    value: string;
    rank: number;
  }[] = [];

  function money(s: string) {

    const cleaned = s.replace(
      /(\d)([.,])\s+(?=\d{2}\b)/g,
      "$1$2"
    );

    const matches = cleaned.match(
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

  function best(
    items: { value: string; rank: number }[]
  ) {
    if (!items.length) return "";

    const rank = Math.max(...items.map(x => x.rank));

    const values = [...new Set(
      items.filter(x => x.rank === rank)
        .map(x => x.value)
    )];

    return values.length === 1 ? values[0] : "";
  }

  lines.forEach((line, i) => {
    const s = normalize(line);

    const ignored =
      /SUB\s*TOTAL|DESCUENTO|DISCOUNT|REDUCERE|AHORRO|\bREST\b|\bCHANGE\b|\bCAMBIO\b|\bSIN IVA\b|\bFARA TVA\b|\bTAX\b|\bTVA\b|\bIVA\b|\bVAT\b/
        .test(
          s.replace(
            /\bINCL(?:UIDO|USA|US)?\.?\s*(TVA|IVA|VAT)\b/g,
            ""
          )
        );

    if (!ignored) {

      let rank = 0;

      if (
        /\b(TOTAL\s+(DE\s+PLATA|A\s+PAGAR|GENERAL|DUE|PAYABLE)|GRAND\s+TOTAL|AMOUNT\s+DUE|IMPORTE\s+TOTAL|SUMA\s+DE\s+PLATA|DE\s+PLATA)\b/
          .test(s)
      ) {
        rank = 4;
      } else if (/^\s*TOTAL\b/.test(s)) {
        rank = 3;
      } else if (
        /^\s*(AMOUNT|IMPORTE)\s*[:=]?\s*(?:EUR|RON|LEI|€)\s*\d/.test(s) ||
        /^\s*(AMOUNT|IMPORTE)\s*[:=]?\s*\d/.test(s) ||
        /^\s*(AMOUNT|IMPORTE)\s*[:=]?\s*$/.test(s)
      ) {
        rank = 2;
      } else if (
        /^\s*(PAGO\s+CON\s+TARJETA|PAID\s+BY\s+CARD|CARD\s+PAYMENT|PLATA\s+CU\s+CARDUL|PLATA\s+CARD)\b/
          .test(s)
      ) {
        rank = 1;
      }

      if (rank) {
        let value = money(s);

        if (
          !value &&
          !/[.,]\s*\d{2}\b/.test(s) &&
          /^(?:[€]|RON|EUR|LEI)?\s*[\d., ]+\s*(?:[€]|RON|EUR|LEI)?$/i
            .test(lines[i + 1] || "")
        ) {
          value = money(lines[i + 1]);
        }

        if (value) {
          totals.push({ value, rank });
        }
      }
    }

    function rememberDate(
      y: number,
      m: number,
      d: number
    ) {
      const fullYear = y >= 100;

      if (!fullYear) y += 2000;
      if (y < 2000 || y > 2099) return;

      const actual = new Date(Date.UTC(y, m - 1, d));

      if (
        actual.getUTCFullYear() !== y ||
        actual.getUTCMonth() !== m - 1 ||
        actual.getUTCDate() !== d
      ) return;

      dates.push({
        value: actual.toISOString().slice(0, 10),
        rank: (
          /\b(DATA|DATE|FECHA)\b/.test(s) ? 2 : 0
        ) + (fullYear ? 1 : 0),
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

  const ron = /\b(RON|LEI|LEU)\b/.test(normalized);

  const eur = /€|\b(EUR|EURO|EUROS)\b/
    .test(normalized);

  let merchant = "";

  if (/\bZ[E3][E3]M[A4]N\b/.test(normalized)) {
    merchant = "Zeeman";
  } else {

    merchant = lines.slice(0, 6).find(line =>
      /\p{L}{3}/u.test(line) &&
      /^(?:[\p{L}][\p{L}\s&.'’-]{2,45})$/u.test(line) &&

      !/BON FISCAL|RECEIPT|FACTURA|TICKET|\bCUI\b|\bCIF\b|\bNIF\b|\bVAT\b|\bDATA\b|\bDATE\b|\bFECHA\b|ADRESA|STRADA|AVENIDA|CALLE|\bTEL\b|WWW\.|HTTP|CASA|SERIE|TOTAL|DEFINICION|PRECIO|DESCRIPTION|PRICE|ARTICOL|PRODUCTO|PAGO|PAYMENT|AMOUNT|VISA|MASTERCARD|GRACIAS|BIENVENIDO|WELCOME/
        .test(normalize(line))

    ) || "";
  }

  return {
    amount: best(totals),
    date: best(dates),
    currency: ron === eur ? "" : ron ? "RON" : "EUR",
    merchant: merchant.slice(0, 120),
  };
}