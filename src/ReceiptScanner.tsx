import { useState, useRef, useEffect } from "react";
import { parseReceipt, type Receipt } from "./receipt";
import "./ReceiptScanner.css";

async function enhanceReceipt(file: File) {

  const bitmap = await createImageBitmap(file);

  try {
    const scale = Math.min(
      2,
      3000 / Math.max(bitmap.width, bitmap.height)
    );

    const canvas = document.createElement("canvas");

    canvas.width = Math.max(
      1, Math.round(bitmap.width * scale)
    );

    canvas.height = Math.max(
      1, Math.round(bitmap.height * scale)
    );

    const ctx = canvas.getContext("2d");

    if (!ctx) return file;

    ctx.drawImage(
      bitmap,
      0,
      0,
      canvas.width,
      canvas.height
    );

    const image = ctx.getImageData(
      0,
      0,
      canvas.width,
      canvas.height
    );

    for (let i = 0; i < image.data.length; i += 4) {

      const gray =
        image.data[i] * 0.299 +
        image.data[i + 1] * 0.587 +
        image.data[i + 2] * 0.114;

      const contrast = Math.max(
        0,
        Math.min(255, (gray - 128) * 1.7 + 128)
      );

      image.data[i] = contrast;
      image.data[i + 1] = contrast;
      image.data[i + 2] = contrast;
    }

    ctx.putImageData(image, 0, 0);

    return canvas;

  } finally {
    bitmap.close();
  }
}

type Props = {
  onApply: (receipt: Receipt) => void;
};

export default function ReceiptScanner({ onApply }: Props) {
  const camera = useRef<HTMLInputElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);

  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<Receipt | null>(null);
  const [rawText, setRawText] = useState("");

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  async function scan(file?: File) {
    if (!file || busy) return;

    setError("");
    setResult(null);
    setRawText("");
    setStatus("");

    if (file.size > 20 * 1024 * 1024) {
      setError("Please select an image smaller than 20 MB.");
      return;
    }

    setBusy(true);
    setStatus("Preparing receipt scanner...");

    try {
      const { createWorker } = await import("tesseract.js");

      if (!mounted.current) return;

      const worker = await createWorker(
        ["eng", "ron", "spa"],
        1,
        {
          logger: message => {
            if (!mounted.current) return;

            if (message.status === "recognizing text") {
              setStatus(
                `Reading receipt... ${Math.round(
                  message.progress * 100
                )}%`
              );
            } else {
              setStatus("Loading recognition engine...");
            }
          }
        }
      );

      try {
        if (!mounted.current) return;

        const { data } = await worker.recognize(file);

        if (!mounted.current) return;

        let recognized = data.text;
        let parsed = parseReceipt(recognized);

        if (!parsed.amount || !parsed.merchant) {

          setStatus("Improving image quality...");

          try {
            const enhanced = await enhanceReceipt(file);

            if (!mounted.current) return;

            const retry = await worker.recognize(enhanced);

            if (!mounted.current) return;

            recognized += "\n" + retry.data.text;

            parsed = parseReceipt(recognized);

          } catch (retryError) {
            console.warn("Enhanced scan failed", retryError);
          }
        }

        if (!recognized.trim()) {
          setError(
            "No readable text found. Try a clearer photo."
          );
          setStatus("");
          return;
        }

        setRawText(recognized);
        setResult(parsed);
        setStatus("Review the detected details.");
      } finally {
        await worker.terminate();
      }
    } catch (err) {
      console.error("Receipt scanning failed:", err);

      if (mounted.current) {
        setError(
          "Unable to scan this receipt. Check your connection or try a JPG or PNG image."
        );
        setStatus("");
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <div className="receipt-scanner">

      <div className="receipt-buttons">

        <button
          type="button"
          disabled={busy}
          onClick={() => camera.current?.click()}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            aria-hidden="true"
          >
            <path d="M4 6h4l2-3h4l2 3h4a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"/>
            <circle cx="12" cy="13" r="4"/>
          </svg>
          Take Photo
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => upload.current?.click()}
        >
          Choose Photo
        </button>

      </div>

      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = "";
          void scan(file);
        }}
      />

      <input
        ref={upload}
        type="file"
        accept="image/*"
        hidden
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = "";
          void scan(file);
        }}
      />

      {status && (
        <p className="receipt-status" role="status">
          {status}
        </p>
      )}

      {error && (
        <p className="receipt-error" role="alert">
          {error}
        </p>
      )}

      {result && (
        <div className="receipt-result">

          <h3>Detected Details</h3>

          <dl>
            <dt>Amount</dt>
            <dd>{result.amount || "Not detected"}</dd>

            <dt>Currency</dt>
            <dd>{result.currency || "Not detected"}</dd>

            <dt>Date</dt>
            <dd>{result.date || "Not detected"}</dd>

            <dt>Merchant</dt>
            <dd>{result.merchant || "Not detected"}</dd>
          </dl>

          <p>
            Verify the details before saving.
            Undetected fields will remain unchanged.
          </p>

          <button
            type="button"
            disabled={busy}
            onClick={() => {
              onApply(result);
              setResult(null);
              setRawText("");
              setStatus(
                "Details applied. Review the expense before saving."
              );
            }}
          >
            Apply to Expense
          </button>

          <details>
            <summary>Recognized Text</summary>
            <pre>{rawText}</pre>
          </details>

        </div>
      )}
    </div>
  );
}