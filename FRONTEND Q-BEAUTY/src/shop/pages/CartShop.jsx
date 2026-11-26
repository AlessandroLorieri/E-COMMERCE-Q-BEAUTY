import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useShop } from "../context/ShopContext";
import { toCents, formatEURFromCents } from "../utils/money";
import { useAuth } from "../context/AuthContext";
import Seo from "../../components/Seo";

import "./CartShop.css";

const IMG_PLACEHOLDER =
    "data:image/svg+xml;utf8," +
    encodeURIComponent(`
    <svg xmlns="http://www.w3.org/2000/svg" width="128" height="128">
      <rect width="100%" height="100%" fill="#1a1a1a"/>
      <rect x="10" y="10" width="108" height="108" rx="12" ry="12" fill="#222" stroke="#3a3a3a"/>
      <text x="50%" y="52%" dominant-baseline="middle" text-anchor="middle"
        fill="#bfa35a" font-family="Arial" font-size="12">Q•BEAUTY</text>
    </svg>
`);

const SET_PRODUCT_ID = "SET EXPERIENCE";
const SET_COMPONENT_IDS = [
    "CREMA IDRATANTE CHERATOLITICA",
    "BURRO EMOLLIENTE",
    "SPRAY IGIENIZZANTE",
];

function normalizeProductKey(v) {
    return String(v || "").trim().toUpperCase();
}

const SET_PRODUCT_KEY = normalizeProductKey(SET_PRODUCT_ID);
const KIT_PRODUCT_KEY = normalizeProductKey("KIT SALON EXPERIENCE");

const KIT_COMPONENT_IDS = [
    ...SET_COMPONENT_IDS,
    "KERATO5",
];

export default function CartShop() {
    const navigate = useNavigate();
    const {
        cart,
        products,
        totals,
        inc,
        dec,
        removeFromCart,
        quote,
        quoteLoading,
        quoteError,
        quoteErrors,
        couponCode,
        setCouponCode,
        partnerCouponCode,
        setPartnerCouponCode,
        orderNote,
        setOrderNote,
        productsLoading,
        productsError
    } = useShop();

    const { user: authUser } = useAuth();

    const couponDiscountCents =
        Number(quote?.couponDiscountCents) ||
        Number(quote?.discountBreakdown?.couponDiscountCents) ||
        0;

    const globalDiscountCents =
        Number(quote?.globalDiscountCents) ||
        Number(quote?.discountBreakdown?.globalDiscountCents) ||
        0;

    const bulkDiscountActive = Boolean(quote?.bulkDiscountActive);
    const bulkPiecesCount = Number(quote?.bulkPiecesCount) || 0;
    const couponEnabled = quote?.couponEnabled !== false;

    const partnerCouponMode = cart.length > 0;

    const couponDisabledReason = String(
        quote?.couponDisabledReason ||
        (
            bulkDiscountActive
                ? "Con 30 o più pezzi si applica automaticamente lo sconto quantità -25%. I coupon promozionali non sono cumulabili."
                : "I coupon promozionali non sono disponibili per questo carrello."
        )
    ).trim();

    const globalDiscountLabel =
        quote?.discountType === "partner30"
            ? "Sconto partner -30%"
            : quote?.discountType === "bulk25"
                ? "Sconto quantità -25%"
                : quote?.discountType === "piva15"
                    ? "Sconto P.IVA -15%"
                    : quote?.discountType === "first10"
                        ? "Primo acquisto -10%"
                        : (quote?.discountLabel || "Sconto");

    const couponLabelCode = quote?.couponCodeApplied || "";

    const subtotalCents = Number(quote?.subtotalCents) || 0;
    const discountCents = Number(quote?.discountCents) || 0;

    const totalFromBackend = Number(quote?.totalCents);
    const totalCentsSafe = Number.isFinite(totalFromBackend)
        ? totalFromBackend
        : Math.max(0, subtotalCents - discountCents);

    const shippingCentsSafe = Number.isFinite(Number(quote?.shippingCents))
        ? Number(quote.shippingCents)
        : 0;

    const totalNoShippingCents = Math.max(0, totalCentsSafe - shippingCentsSafe);

    const couponAppliedCode = quote?.couponCodeApplied ? String(quote.couponCodeApplied).trim() : "";

    const partnerAppliedCode = quote?.partnerCouponCodeApplied
        ? String(quote.partnerCouponCodeApplied).trim()
        : "";

    const couponErrorMsg = quoteErrors?.couponCode ? String(quoteErrors.couponCode) : "";
    const partnerCouponErrorMsg = quoteErrors?.partnerCouponCode ? String(quoteErrors.partnerCouponCode) : "";

    const genericQuoteMsg =
        !couponErrorMsg && !partnerCouponErrorMsg && quoteError
            ? String(quoteError)
            : "";

    const [couponDraft, setCouponDraft] = useState(couponCode || "");
    const [autoCouponMsg, setAutoCouponMsg] = useState("");
    const [lastAutoClearedCode, setLastAutoClearedCode] = useState("");

    const [partnerCouponDraft, setPartnerCouponDraft] = useState(partnerCouponCode || "");
    const [autoPartnerCouponMsg, setAutoPartnerCouponMsg] = useState("");
    const [lastAutoClearedPartnerCode, setLastAutoClearedPartnerCode] = useState("");

    const [stockNoticeId, setStockNoticeId] = useState("");
    const [stockNoticeText, setStockNoticeText] = useState("");

    useEffect(() => {
        setCouponDraft(couponCode || "");
    }, [couponCode]);

    useEffect(() => {
        setPartnerCouponDraft(partnerCouponCode || "");
    }, [partnerCouponCode]);

    useEffect(() => {
        if (!stockNoticeId) return;

        const t = setTimeout(() => {
            setStockNoticeId("");
            setStockNoticeText("");
        }, 2200);

        return () => clearTimeout(t);
    }, [stockNoticeId, stockNoticeText]);

    useEffect(() => {
        if (couponEnabled) return;

        if (couponDraft) setCouponDraft("");
        if (couponCode) setCouponCode("");

        setLastAutoClearedCode("");
        setAutoCouponMsg("");
    }, [couponEnabled, couponCode, couponDraft, setCouponCode]);

    useEffect(() => {
        if (partnerCouponMode) return;

        if (partnerCouponDraft) setPartnerCouponDraft("");
        if (partnerCouponCode) setPartnerCouponCode("");

        setLastAutoClearedPartnerCode("");
        setAutoPartnerCouponMsg("");
    }, [
        partnerCouponMode,
        partnerCouponCode,
        partnerCouponDraft,
        setPartnerCouponCode,
    ]);

    useEffect(() => {
        const code = String(couponCode || "").trim();
        if (!code) return;
        if (!couponErrorMsg) return;

        if (quoteLoading) return;

        const msg = String(couponErrorMsg).toLowerCase();

        const shouldAutoClear =
            msg.includes("scad") ||
            msg.includes("expired") ||
            msg.includes("non valido") ||
            msg.includes("invalid") ||
            msg.includes("inesistente") ||
            msg.includes("not valid");

        if (!shouldAutoClear) return;

        if (lastAutoClearedCode === code) return;

        setLastAutoClearedCode(code);

        setCouponDraft("");
        setCouponCode("");

        setAutoCouponMsg(`Il coupon "${code}" non è valido o è scaduto.`);
    }, [couponCode, couponErrorMsg, quoteLoading, lastAutoClearedCode, setCouponCode]);

    useEffect(() => {
        const code = String(partnerCouponCode || "").trim();
        if (!code) return;
        if (!partnerCouponErrorMsg) return;

        if (quoteLoading) return;

        const msg = String(partnerCouponErrorMsg).toLowerCase();

        const shouldAutoClear =
            msg.includes("non valido") ||
            msg.includes("invalid") ||
            msg.includes("inesistente") ||
            msg.includes("not valid");

        if (!shouldAutoClear) return;

        if (lastAutoClearedPartnerCode === code) return;

        setLastAutoClearedPartnerCode(code);

        setPartnerCouponDraft("");
        setPartnerCouponCode("");

        setAutoPartnerCouponMsg(`Il codice partner "${code}" non è valido.`);
    }, [
        partnerCouponCode,
        partnerCouponErrorMsg,
        quoteLoading,
        lastAutoClearedPartnerCode,
        setPartnerCouponCode,
    ]);

    function applyCoupon() {
        if (!couponEnabled) return;

        const code = String(couponDraft || "").trim().toUpperCase();
        setAutoCouponMsg("");
        setLastAutoClearedCode("");
        setCouponDraft(code);
        setCouponCode(code);
    }

    function clearCoupon() {
        setAutoCouponMsg("");
        setLastAutoClearedCode("");
        setCouponDraft("");
        setCouponCode("");
    }

    function applyPartnerCoupon() {
        if (!partnerCouponMode) return;

        const code = String(partnerCouponDraft || "")
            .trim()
            .toUpperCase()
            .replace(/\s+/g, "");

        setAutoPartnerCouponMsg("");
        setLastAutoClearedPartnerCode("");
        setPartnerCouponDraft(code);
        setPartnerCouponCode(code);
    }

    function clearPartnerCoupon() {
        setAutoPartnerCouponMsg("");
        setLastAutoClearedPartnerCode("");
        setPartnerCouponDraft("");
        setPartnerCouponCode("");
    }

    const quoteMap = new Map();
    for (const it of (quote?.items || [])) {
        if (it?.productSlug) quoteMap.set(String(it.productSlug), it);
        if (it?.productId) quoteMap.set(String(it.productId), it);
        if (it?.productRef) quoteMap.set(String(it.productRef), it);
    }

    function getQuoteItemForCartRow(p) {
        const keys = [
            p?.id,
            p?.productId,
            p?._id,
            p?.productRef,
            p?.productSlug,
        ]
            .filter(Boolean)
            .map((x) => String(x));

        for (const k of keys) {
            const it = quoteMap.get(k);
            if (it) return it;
        }
        return null;
    }


    function handleCheckout() {
        if (!authUser) {
            navigate("/shop/login?next=/shop/cart");
            return;
        }

        if (
            quoteLoading ||
            quoteError ||
            productsLoading ||
            productsError
        ) {
            return;
        }

        navigate("/shop/checkout");
    }


    function getProductStockQty(product) {
        const raw = Number(product?.stockQty);
        if (!Number.isFinite(raw)) return null;
        return Math.max(0, Math.floor(raw));
    }

    function getProductKey(product) {
        return normalizeProductKey(product?.productId || product?.id || product?.name);
    }


    function getCartQtyForKey(productKey) {
        return cart.reduce((sum, item) => {
            return sum + (
                getProductKey(item) === productKey
                    ? Math.max(0, Number(item?.qty) || 0)
                    : 0
            );
        }, 0);
    }

    function getRemainingComponentQty(componentId) {
        const key = normalizeProductKey(componentId);

        const component = products.find(
            (p) => getProductKey(p) === key
        );

        if (
            !component ||
            component.__active === false ||
            component.isActive === false
        ) {
            return 0;
        }

        const stockQty = getProductStockQty(component);

        if (stockQty === null) return 0;

        const singleQty = getCartQtyForKey(key);

        const setQty = SET_COMPONENT_IDS.some(
            (id) => normalizeProductKey(id) === key
        )
            ? getCartQtyForKey(SET_PRODUCT_KEY)
            : 0;

        const kitQty = KIT_COMPONENT_IDS.some(
            (id) => normalizeProductKey(id) === key
        )
            ? getCartQtyForKey(KIT_PRODUCT_KEY)
            : 0;

        return Math.max(
            0,
            stockQty - singleQty - setQty - kitQty
        );
    }

    function getAdditionalAvailableQty(product) {
        const key = getProductKey(product);

        const componentIds = key === SET_PRODUCT_KEY
            ? SET_COMPONENT_IDS
            : key === KIT_PRODUCT_KEY
                ? KIT_COMPONENT_IDS
                : null;

        return componentIds
            ? Math.min(
                ...componentIds.map(getRemainingComponentQty)
            )
            : getRemainingComponentQty(key);
    }


    function handleInc(product) {
        const additionalAvailable = getAdditionalAvailableQty(product);
        const stockQty = getProductStockQty(product);

        if (additionalAvailable <= 0) {
            setStockNoticeId(String(product?.id || ""));
            setStockNoticeText(
                stockQty === 0
                    ? "Prodotto esaurito."
                    : "Hai raggiunto la quantità massima disponibile per questo prodotto."
            );
            return;
        }

        setStockNoticeId("");
        setStockNoticeText("");
        inc(product.id);
    }

    return (
        <>
            <Seo
                title="Carrello | Q•BEAUTY"
                description="Carrello acquisti Q•BEAUTY."
                canonical="/shop/cart"
                noindex
            />

            <div className="container py-4 shop-cart">
                <div className="d-flex align-items-center mb-4 shop-cart-header gap-2">
                    <h1 className="mb-0 flex-grow-1" style={{ minWidth: 0 }}>
                        Carrello
                    </h1>

                    <Link
                        to="/shop"
                        className="btn btn-outline-light btn-sm flex-shrink-0 text-nowrap"
                    >
                        Torna allo shop
                    </Link>
                </div>

                {productsError ? (
                    <div className="alert alert-warning py-2">
                        Non riesco a caricare i prodotti. Alcuni dettagli potrebbero mancare.
                        <div className="text-muted" style={{ fontSize: 13 }}>{productsError}</div>
                    </div>
                ) : null}

                {cart.length === 0 ? (
                    <p>Il carrello è vuoto.</p>
                ) : (
                    <>
                        <div className="list-group mb-4 shop-cart-list">
                            {cart.map((p) => {
                                const imgSrc = p.image || IMG_PLACEHOLDER;

                                const qi = getQuoteItemForCartRow(p);

                                const qty = Number(p?.qty) || 1;

                                const lineCents =
                                    !quoteLoading &&
                                        !quoteError &&
                                        qi?.lineTotalCents != null &&
                                        Number.isFinite(Number(qi.lineTotalCents))
                                        ? Number(qi.lineTotalCents)
                                        : (
                                            p.price !== "" && p.price != null
                                                ? toCents(p.price) * qty
                                                : null
                                        );

                                return (
                                    <div key={p.id} className="list-group-item d-flex gap-3 align-items-center">
                                        <img
                                            key={imgSrc}
                                            src={imgSrc}
                                            alt={p.name || "Prodotto"}
                                            loading="lazy"
                                            decoding="async"
                                            onError={(e) => {
                                                e.currentTarget.src = IMG_PLACEHOLDER;
                                            }}
                                            style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 8 }}
                                        />

                                        <div className="flex-grow-1">
                                            <div className="d-flex justify-content-between">
                                                <strong>{p.name || "Prodotto"}</strong>

                                                {lineCents == null ? (
                                                    <span className="text-muted">{productsLoading ? "…" : "—"}</span>
                                                ) : (
                                                    <span>{formatEURFromCents(lineCents)}</span>
                                                )}
                                            </div>

                                            <div className="d-flex align-items-center gap-2 mt-2">
                                                <button className="btn btn-outline-secondary btn-sm" onClick={() => dec(p.id)}>
                                                    -
                                                </button>

                                                <span style={{ minWidth: 28, textAlign: "center" }}>{p.qty}</span>

                                                <button className="btn btn-outline-secondary btn-sm" onClick={() => handleInc(p)}>
                                                    +
                                                </button>

                                                <button
                                                    className="btn btn-outline-danger btn-sm ms-auto"
                                                    onClick={() => removeFromCart(p.id)}
                                                >
                                                    Rimuovi
                                                </button>
                                            </div>
                                            {stockNoticeId === String(p.id) ? (
                                                <div className="mt-2 text-warning" style={{ fontSize: 13 }}>
                                                    {stockNoticeText}
                                                </div>
                                            ) : null}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        <div className="card p-3 shop-cart-summary">
                            <div className="d-flex justify-content-between">
                                <span>Subtotale</span>
                                <strong>{formatEURFromCents(quote?.subtotalCents || 0)}</strong>
                            </div>

                            {globalDiscountCents > 0 ? (
                                <div className="d-flex justify-content-between mt-2">
                                    <span>{globalDiscountLabel}</span>
                                    <strong>- {formatEURFromCents(globalDiscountCents)}</strong>
                                </div>
                            ) : null}

                            {couponDiscountCents > 0 ? (
                                <div className="d-flex justify-content-between mt-2">
                                    <span>Coupon{couponLabelCode ? ` ${couponLabelCode}` : ""}</span>
                                    <strong>- {formatEURFromCents(couponDiscountCents)}</strong>
                                </div>
                            ) : null}

                            {(globalDiscountCents + couponDiscountCents) > 0 ? (
                                <div className="d-flex justify-content-between mt-2">
                                    <span className="text-muted">Sconto totale</span>
                                    <strong className="text-muted">- {formatEURFromCents(globalDiscountCents + couponDiscountCents)}</strong>
                                </div>
                            ) : null}

                            <hr />

                            <div className="d-flex justify-content-between">
                                <span>Totale</span>
                                <strong>{formatEURFromCents(totalNoShippingCents)}</strong>
                            </div>

                            <div className="mt-3 shop-coupon">
                                <div className="shop-coupon__section">
                                    {couponEnabled ? (
                                        <>
                                            <div className="d-flex align-items-start justify-content-between gap-2 mb-1">
                                                <div>
                                                    <label className="form-label m-0" style={{ fontSize: 15 }}>
                                                        Coupon promozionale
                                                    </label>

                                                    <div className="shop-coupon__hint mt-1">
                                                        Inserisci qui coupon standard, promo o codici ricevuti via email.
                                                    </div>
                                                </div>

                                                {couponAppliedCode ? (
                                                    <span className="shop-coupon__badge" title="Coupon applicato">
                                                        <span className="shop-coupon__badge-label">Applicato:</span>
                                                        <strong className="shop-coupon__badge-code">{couponAppliedCode}</strong>
                                                        <button
                                                            type="button"
                                                            className="shop-coupon__badge-x"
                                                            onClick={clearCoupon}
                                                            disabled={quoteLoading}
                                                            aria-label="Rimuovi coupon"
                                                            title="Rimuovi coupon"
                                                        >
                                                            ×
                                                        </button>
                                                    </span>
                                                ) : null}
                                            </div>

                                            <div className="shop-coupon__hint mb-2">
                                                Hai un codice partner? Usa il campo dedicato qui sotto.
                                            </div>

                                            <div className="shop-coupon__group">
                                                <input
                                                    className="form-control shop-coupon__input"
                                                    placeholder="Inserisci coupon promozionale"
                                                    value={couponDraft}
                                                    onChange={(e) => setCouponDraft(e.target.value)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === "Enter") {
                                                            e.preventDefault();
                                                            applyCoupon();
                                                        }
                                                    }}
                                                    disabled={quoteLoading}
                                                    inputMode="text"
                                                    autoCapitalize="characters"
                                                    autoCorrect="off"
                                                    spellCheck={false}
                                                />

                                                <button
                                                    className="btn shop-coupon__btn shop-coupon__btn--apply"
                                                    type="button"
                                                    onClick={applyCoupon}
                                                    disabled={quoteLoading}
                                                >
                                                    Applica
                                                </button>

                                                <button
                                                    className="btn shop-coupon__btn shop-coupon__btn--reset"
                                                    type="button"
                                                    onClick={clearCoupon}
                                                    disabled={quoteLoading}
                                                >
                                                    Reset
                                                </button>
                                            </div>

                                            {autoCouponMsg ? (
                                                <div className="shop-coupon__msg shop-coupon__msg--error">
                                                    {autoCouponMsg}
                                                </div>
                                            ) : null}

                                            {!autoCouponMsg && couponErrorMsg && !quoteLoading ? (
                                                <div className="shop-coupon__msg shop-coupon__msg--error">
                                                    {couponErrorMsg}
                                                </div>
                                            ) : null}

                                            {!couponErrorMsg && couponAppliedCode && couponDiscountCents > 0 && !quoteLoading ? (
                                                <div className="shop-coupon__msg shop-coupon__msg--success">
                                                    Coupon <b>{couponAppliedCode}</b> applicato: - {formatEURFromCents(couponDiscountCents)}
                                                </div>
                                            ) : null}

                                            {!couponErrorMsg && genericQuoteMsg ? (
                                                <div className="shop-coupon__msg shop-coupon__msg--info">
                                                    {genericQuoteMsg}
                                                </div>
                                            ) : null}

                                            {!authUser ? (
                                                <div className="shop-coupon__hint">
                                                    Il coupon verrà verificato dopo l’accesso.
                                                </div>
                                            ) : null}

                                            {quoteLoading ? (
                                                <div className="shop-coupon__hint">
                                                    Verifica coupon in corso…
                                                </div>
                                            ) : null}
                                        </>
                                    ) : (
                                        <>
                                            <div className="d-flex align-items-center justify-content-between mb-1">
                                                <label className="form-label m-0" style={{ fontSize: 15 }}>
                                                    Coupon promozionale
                                                </label>
                                            </div>


                                            <div className="shop-coupon__msg shop-coupon__msg--info">
                                                {couponDisabledReason}
                                            </div>

                                            {genericQuoteMsg && !quoteLoading ? (
                                                <div className="shop-coupon__msg shop-coupon__msg--error">
                                                    {genericQuoteMsg}
                                                </div>
                                            ) : null}

                                            {bulkDiscountActive ? (

                                                <div className="shop-coupon__hint">
                                                    Pezzi conteggiati per la soglia quantità: <b>{bulkPiecesCount}</b>
                                                </div>
                                            ) : null}

                                            <div className="shop-coupon__hint mt-2">
                                                Hai un codice partner? Usa il campo dedicato qui sotto.
                                            </div>
                                        </>
                                    )}
                                </div>

                                <div className="mt-3 pt-3 border-top border-secondary shop-coupon__section shop-coupon__section--partner">
                                    <div className="d-flex align-items-start justify-content-between gap-2 mb-1">
                                        <div>
                                            <label className="form-label m-0" style={{ fontSize: 15 }}>
                                                Codice Partner Q•BEAUTY -30%
                                            </label>

                                            <div className="shop-coupon__hint mt-1">
                                                Riservato ai centri partner Q•BEAUTY.
                                            </div>
                                        </div>

                                        {partnerAppliedCode ? (
                                            <span className="shop-coupon__badge" title="Codice partner applicato">
                                                <span className="shop-coupon__badge-label">Applicato:</span>
                                                <strong className="shop-coupon__badge-code">{partnerAppliedCode}</strong>
                                                <button
                                                    type="button"
                                                    className="shop-coupon__badge-x"
                                                    onClick={clearPartnerCoupon}
                                                    disabled={quoteLoading}
                                                    aria-label="Rimuovi codice partner"
                                                    title="Rimuovi codice partner"
                                                >
                                                    ×
                                                </button>
                                            </span>
                                        ) : null}
                                    </div>

                                    <div className="shop-coupon__hint mb-2">
                                        Se la collaborazione è già attiva, puoi usare il codice anche sotto i 30 pezzi.
                                        Se devi attivare o rinnovare la collaborazione, servono almeno 30 pezzi.
                                        <br />
                                        <b>Il codice partner non va inserito nel campo coupon promozionale.</b>
                                    </div>

                                    <div className="shop-coupon__group">
                                        <input
                                            className="form-control shop-coupon__input"
                                            placeholder="Inserisci codice partner"
                                            value={partnerCouponDraft}
                                            onChange={(e) => setPartnerCouponDraft(e.target.value)}
                                            onKeyDown={(e) => {
                                                if (e.key === "Enter") {
                                                    e.preventDefault();
                                                    applyPartnerCoupon();
                                                }
                                            }}
                                            disabled={quoteLoading || !partnerCouponMode}
                                            inputMode="text"
                                            autoCapitalize="characters"
                                            autoCorrect="off"
                                            spellCheck={false}
                                        />

                                        <button
                                            className="btn shop-coupon__btn shop-coupon__btn--apply"
                                            type="button"
                                            onClick={applyPartnerCoupon}
                                            disabled={quoteLoading || !partnerCouponMode}
                                        >
                                            Applica partner
                                        </button>

                                        <button
                                            className="btn shop-coupon__btn shop-coupon__btn--reset"
                                            type="button"
                                            onClick={clearPartnerCoupon}
                                            disabled={quoteLoading}
                                        >
                                            Reset
                                        </button>
                                    </div>

                                    {autoPartnerCouponMsg ? (
                                        <div className="shop-coupon__msg shop-coupon__msg--error">
                                            {autoPartnerCouponMsg}
                                        </div>
                                    ) : null}

                                    {!autoPartnerCouponMsg && partnerCouponErrorMsg && !quoteLoading ? (
                                        <div className="shop-coupon__msg shop-coupon__msg--error">
                                            {partnerCouponErrorMsg}
                                        </div>
                                    ) : null}

                                    {!partnerCouponErrorMsg && quote?.partnerDiscountActive && partnerAppliedCode && !quoteLoading ? (
                                        <div className="shop-coupon__msg shop-coupon__msg--success">
                                            Codice partner <b>{partnerAppliedCode}</b> applicato: sconto -30%
                                            {quote?.partnerName ? <> · {quote.partnerName}</> : null}
                                        </div>
                                    ) : null}

                                    {!partnerCouponErrorMsg && quote?.partnerActivationEligible && partnerAppliedCode && !quoteLoading ? (
                                        <div className="shop-coupon__hint">
                                            Questo ordine attiverà o rinnoverà la collaborazione partner per 12 mesi dopo il pagamento.
                                        </div>
                                    ) : null}

                                    {!partnerCouponErrorMsg && quote?.partnerAssociationActive && partnerAppliedCode && !quoteLoading ? (
                                        <div className="shop-coupon__hint">
                                            Collaborazione partner già attiva: il -30% è disponibile anche sotto i 30 pezzi.
                                        </div>
                                    ) : null}

                                    {quoteLoading ? (
                                        <div className="shop-coupon__hint">
                                            Verifica codice partner in corso…
                                        </div>
                                    ) : null}
                                </div>
                            </div>

                            <div className="mt-3">
                                <label className="form-label m-0" style={{ fontSize: 15 }}>
                                    Note ordine
                                </label>

                                <textarea
                                    className="form-control mt-2"
                                    rows={4}
                                    maxLength={500}
                                    placeholder="Inserisci eventuali note per il tuo ordine..."
                                    value={orderNote}
                                    onChange={(e) => setOrderNote(e.target.value)}
                                />

                                <div className="text-muted mt-1" style={{ fontSize: 12 }}>
                                    {String(orderNote || "").length}/500
                                </div>
                            </div>

                            <div className="d-flex justify-content-end gap-2 mt-3">
                                {!authUser ? (
                                    <Link to="/shop/login?next=/shop/cart" className="btn shop-btn-primary">
                                        Accedi per continuare
                                    </Link>
                                ) : (

                                    <button
                                        className="btn shop-btn-primary"
                                        type="button"
                                        onClick={handleCheckout}
                                        disabled={
                                            quoteLoading ||
                                            Boolean(quoteError) ||
                                            productsLoading ||
                                            Boolean(productsError)
                                        }
                                    >
                                        {quoteLoading || productsLoading
                                            ? "Verifica carrello..."
                                            : "Checkout"}
                                    </button>

                                )}
                            </div>

                            <div className="text-muted mt-2" style={{ fontSize: 12 }}>
                                Articoli: {totals.items}
                            </div>
                        </div>
                    </>
                )}
            </div>
        </>

    );
}
