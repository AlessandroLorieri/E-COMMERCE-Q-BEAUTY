import { useEffect, useState } from "react";
import "./PopupSpedizioni.css";

export default function PopupSpedizioni() {
    const [open, setOpen] = useState(true);

    // false = nasconde il blocco restock | true = mostra il blocco restock
    const SHOW_RESTOCK = false;

    useEffect(() => {
        function onKeyDown(e) {
            if (e.key === "Escape") {
                setOpen(false);
            }
        }

        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, []);

    if (!open) return null;

    return (
        <div
            className="popup-spedizioni__overlay"
            onClick={() => setOpen(false)}
            aria-hidden="true"
        >
            <div
                className="popup-spedizioni"
                role="dialog"
                aria-modal="true"
                aria-label={
                    SHOW_RESTOCK
                        ? "Avviso spedizioni e nuovo restock"
                        : "Avviso spedizioni"
                }
                onClick={(e) => e.stopPropagation()}
            >
                <button
                    type="button"
                    className="popup-spedizioni__close"
                    onClick={() => setOpen(false)}
                    aria-label="Chiudi popup"
                >
                    ×
                </button>

                <div className="popup-spedizioni__eyebrow">AVVISO SPEDIZIONI BLACK FRIDAY</div>

                <div className="popup-spedizioni__titleWrap">
                    {/* <span className="diamond_small" aria-hidden="true" /> */}

                    <h2 className="popup-spedizioni__title">
                        <span style={{ display: "block" }}>
                            ALCUNI PRODOTTI SONO MOMENTANEAMENTE SOLD OUT, MA ACQUISTABILI IN PREORDINE.
                        </span>

                        <span style={{ display: "block", marginTop: "10px" }}>
                            GLI ORDINI CONTENENTI QUESTI PRODOTTI SARANNO SPEDITI NON APPENA DISPONIBILI, ENTRO E NON OLTRE IL 9 DICEMBRE 2026.
                        </span>
                    </h2>

                    {/* <span className="diamond_small" aria-hidden="true" /> */}
                </div>

                {SHOW_RESTOCK ? (
                    <div className="popup-spedizioni__restock">
                        <div className="popup-spedizioni__restockLabel">
                            NUOVO RESTOCK
                        </div>

                        <div className="popup-spedizioni__restockDate">
                            IL 06/08
                        </div>
                    </div>
                ) : null}
            </div>
        </div>
    );
}