import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../shop/context/AuthContext";

function formatEURFromCents(cents) {
    const value = (Number(cents || 0) / 100) || 0;
    return new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" }).format(value);
}

function eurosToCents(eurString) {
    const raw = String(eurString ?? "").trim().replace(",", ".");
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n * 100);
}

function normalizeUrlLines(text) {
    const lines = String(text ?? "")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);

    const seen = new Set();
    const out = [];
    for (const l of lines) {
        if (!seen.has(l)) {
            seen.add(l);
            out.push(l);
        }
    }
    return out;
}


const MAX_MEDIA_URL_LENGTH = 2048;
const MAX_GALLERY_IMAGES = 12;

const ALLOWED_MEDIA_HOSTS = new Set([
    "cdn.qbeautyshop.it",
]);

const ALLOWED_MEDIA_EXTENSIONS = new Set([
    ".jpg",
    ".jpeg",
    ".png",
    ".webp",
    ".avif",
    ".gif",
]);

function hasAllowedImageExtension(pathname) {
    const p = String(pathname || "").toLowerCase();
    if (!p || p.endsWith("/")) return false;

    for (const ext of ALLOWED_MEDIA_EXTENSIONS) {
        if (p.endsWith(ext)) return true;
    }
    return false;
}

function isValidProductMediaUrl(s) {
    const raw = String(s ?? "").trim();
    if (!raw) return false;
    if (raw.length > MAX_MEDIA_URL_LENGTH) return false;

    try {
        const u = new URL(raw);

        if (u.protocol !== "https:") return false;
        if (u.username || u.password) return false;

        const hostname = String(u.hostname || "").toLowerCase();
        if (!ALLOWED_MEDIA_HOSTS.has(hostname)) return false;

        if (!hasAllowedImageExtension(u.pathname)) return false;

        return true;
    } catch {
        return false;
    }
}

function isValidHttpUrlString(s) {
    return isValidProductMediaUrl(s);
}


const SET_PRODUCT_ID = "SET EXPERIENCE";
const KIT_PRODUCT_ID = "KIT SALON EXPERIENCE";

const SET_COMPONENT_IDS = [
    "CREMA IDRATANTE CHERATOLITICA",
    "BURRO EMOLLIENTE",
    "SPRAY IGIENIZZANTE",
];

const KIT_COMPONENT_IDS = [
    ...SET_COMPONENT_IDS,
    "KERATO5",
];

function normalizeProductKey(v) {
    return String(v || "").trim().toUpperCase();
}

function isSetExperience(productId) {
    return normalizeProductKey(productId) === normalizeProductKey(SET_PRODUCT_ID);
}

function hasDedicatedBundlePricing(productId) {
    const key = normalizeProductKey(productId);

    return (
        key === normalizeProductKey(SET_PRODUCT_ID) ||
        key === normalizeProductKey(KIT_PRODUCT_ID)
    );
}

function getCalculatedBundleStock(productsList, productId) {
    const key = normalizeProductKey(productId);

    const componentIds =
        key === normalizeProductKey(SET_PRODUCT_ID)
            ? SET_COMPONENT_IDS
            : key === normalizeProductKey(KIT_PRODUCT_ID)
                ? KIT_COMPONENT_IDS
                : null;

    if (!componentIds || !Array.isArray(productsList)) {
        return null;
    }

    const byProductId = new Map(
        productsList.map((p) => [
            normalizeProductKey(p?.productId || p?.id),
            p,
        ])
    );

    return Math.min(
        ...componentIds.map((id) => {
            const product = byProductId.get(normalizeProductKey(id));
            const stock = Number(product?.stockQty);

            return product?.isActive && Number.isFinite(stock)
                ? Math.max(0, Math.floor(stock))
                : 0;
        })
    );
}


export default function AdminProducts() {
    const navigate = useNavigate();
    const { authFetch } = useAuth();

    const [loading, setLoading] = useState(false);
    const [errMsg, setErrMsg] = useState("");

    const [products, setProducts] = useState([]);
    const [page, setPage] = useState(1);
    const [limit] = useState(20);
    const [pages, setPages] = useState(1);
    const [total, setTotal] = useState(0);
    const [q, setQ] = useState("");

    const [mode, setMode] = useState("create");
    const [editingId, setEditingId] = useState(null);
    const [form, setForm] = useState({
        productId: "",
        name: "",
        priceEur: "",
        pivaPriceEur: "",
        compareAtPriceEur: "",

        saleEnabled: false,
        salePriceEur: "",
        saleBlocksCustomerDiscounts: true,
        saleBlocksCoupons: true,

        stockQty: "0",
        sortOrder: "9999",
        isActive: true,

        imageUrl: "",
        galleryImageUrlsText: "",
        shortDesc: "",
        description: "",
        howToText: "",
        ingredientsText: "",

        badgeEnabled: false,
        badgePrivateText: "",
        badgePivaText: "",
        badgeBgColor: "",
        badgeTextColor: "",
    });

    const [formErrors, setFormErrors] = useState({});

    const canGoPrev = page > 1;
    const canGoNext = page < pages;

    const queryString = useMemo(() => {
        const sp = new URLSearchParams();
        sp.set("page", String(page));
        sp.set("limit", String(limit));
        if (q.trim()) sp.set("q", q.trim());
        return sp.toString();
    }, [page, limit, q]);


    const [allActiveProducts, setAllActiveProducts] = useState(null);

    const calculatedSetStock = useMemo(
        () => getCalculatedBundleStock(allActiveProducts, SET_PRODUCT_ID) ?? 0,
        [allActiveProducts]
    );

    const calculatedKitStock = useMemo(
        () => getCalculatedBundleStock(allActiveProducts, KIT_PRODUCT_ID) ?? 0,
        [allActiveProducts]
    );

    const formIsSet = isSetExperience(form.productId);

    const formHasDedicatedPivaPrice = hasDedicatedBundlePricing(form.productId);


    async function apiFetch(path, options = {}) {
        let res;

        try {
            res = await authFetch(path, {
                ...options,
                headers: {
                    ...(options.headers || {}),
                    "Content-Type": "application/json",
                },
            });
        } catch (e) {
            if (e?.code === "SESSION_EXPIRED") {
                const next = encodeURIComponent("/admin/products");
                navigate(`/shop/login?next=${next}`, { replace: true });
                throw new Error("Sessione scaduta, rifai login");
            }
            throw e;
        }

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const msg = data?.message || "Errore richiesta";
            const err = new Error(msg);
            err.payload = data;
            throw err;
        }

        return data;
    }


    async function loadProducts() {
        setErrMsg("");
        setLoading(true);
        setAllActiveProducts(null);

        try {
            const data = await apiFetch(
                `/api/products/admin?${queryString}`,
                { method: "GET" }
            );

            setProducts(data.products || []);
            setPage(data.page || 1);
            setPages(data.pages || 1);
            setTotal(data.total || 0);

            try {
                const activeData = await apiFetch(
                    "/api/products",
                    { method: "GET" }
                );

                if (!Array.isArray(activeData?.products)) {
                    throw new Error("Elenco prodotti attivi non valido");
                }

                setAllActiveProducts(activeData.products);
            } catch (stockError) {
                setAllActiveProducts(null);
                setErrMsg(
                    "Impossibile verificare le giacenze dei kit: " +
                    (stockError.message || "Errore caricamento")
                );
            }
        } catch (e) {
            setErrMsg(e.message || "Errore caricamento prodotti");
        } finally {
            setLoading(false);
        }
    }


    useEffect(() => {
        loadProducts();
    }, [queryString]);

    function resetForm() {
        setMode("create");
        setEditingId(null);
        setForm({
            productId: "",
            name: "",
            priceEur: "",
            pivaPriceEur: "",
            compareAtPriceEur: "",

            saleEnabled: false,
            salePriceEur: "",
            saleBlocksCustomerDiscounts: true,
            saleBlocksCoupons: true,

            stockQty: "0",
            sortOrder: "9999",
            isActive: true,

            imageUrl: "",
            galleryImageUrlsText: "",
            shortDesc: "",
            description: "",
            howToText: "",
            ingredientsText: "",

            badgeEnabled: false,
            badgePrivateText: "",
            badgePivaText: "",
            badgeBgColor: "",
            badgeTextColor: "",
        });

        setFormErrors({});
    }

    function startEdit(p) {
        setMode("edit");
        setEditingId(p.productId || p._id);
        setForm({
            productId: p.productId || "",
            name: p.name || "",
            priceEur: String(((Number(p.priceCents || 0) / 100) || 0).toFixed(2)).replace(".", ","),
            pivaPriceEur:
                p.pivaPriceCents == null
                    ? ""
                    : (Number(p.pivaPriceCents) / 100).toFixed(2).replace(".", ","),
            compareAtPriceEur:
                p.compareAtPriceCents == null
                    ? ""
                    : String(((Number(p.compareAtPriceCents || 0) / 100) || 0).toFixed(2)).replace(".", ","),

            saleEnabled: !!p.saleEnabled,
            salePriceEur:
                p.salePriceCents == null
                    ? ""
                    : String(((Number(p.salePriceCents || 0) / 100) || 0).toFixed(2)).replace(".", ","),
            saleBlocksCustomerDiscounts: p.saleBlocksCustomerDiscounts !== false,
            saleBlocksCoupons: p.saleBlocksCoupons !== false,

            stockQty: String(p.stockQty ?? 0),
            sortOrder: String(p.sortOrder ?? 9999),
            isActive: !!p.isActive,

            imageUrl: p.imageUrl || "",
            galleryImageUrlsText: Array.isArray(p.galleryImageUrls) ? p.galleryImageUrls.join("\n") : "",
            shortDesc: p.shortDesc || "",
            description: p.description || "",
            howToText: Array.isArray(p.howTo) ? p.howTo.join("\n") : "",
            ingredientsText: Array.isArray(p.ingredients) ? p.ingredients.join("\n") : "",

            badgeEnabled: !!p?.badge?.enabled,
            badgePrivateText: p?.badge?.privateText || "",
            badgePivaText: p?.badge?.pivaText || "",
            badgeBgColor: p?.badge?.bgColor || "",
            badgeTextColor: p?.badge?.textColor || "",
        });

        setFormErrors({});
        setErrMsg("");
    }

    function validateForm() {
        const errors = {};

        const stock = Number(String(form.stockQty ?? "").trim());
        if (!Number.isFinite(stock) || stock < 0) errors.stockQty = "Stock non valido";

        const sortOrder = Number(String(form.sortOrder ?? "").trim());
        if (!Number.isFinite(sortOrder) || sortOrder < 0) errors.sortOrder = "Ordine non valido";

        if (mode === "create") {
            if (!String(form.productId || "").trim()) errors.productId = "productId richiesto";
        }

        if (!String(form.name || "").trim()) errors.name = "Nome richiesto";

        const priceCents = eurosToCents(form.priceEur);
        if (priceCents === null) errors.priceEur = "Prezzo non valido";

        const pivaPriceRaw = String(form.pivaPriceEur ?? "").trim();

        const pivaPriceCents = pivaPriceRaw
            ? eurosToCents(pivaPriceRaw)
            : null;

        if (
            formHasDedicatedPivaPrice &&
            pivaPriceRaw &&
            pivaPriceCents === null
        ) {
            errors.pivaPriceEur = "Prezzo P.IVA non valido";
        }

        const compareRaw = String(form.compareAtPriceEur ?? "").trim();
        let compareAtPriceCents = undefined;
        let compareAtClear = false;

        if (compareRaw) {
            const v = eurosToCents(compareRaw);
            if (v === null) errors.compareAtPriceEur = "Prezzo originale non valido";
            else if (priceCents !== null && v < priceCents) errors.compareAtPriceEur = "Deve essere >= del prezzo finale";
            else compareAtPriceCents = v;
        } else {
            compareAtClear = true;
        }

        const saleRaw = String(form.salePriceEur ?? "").trim();
        let salePriceCents = undefined;
        let salePriceClear = false;

        if (saleRaw) {
            const v = eurosToCents(saleRaw);

            if (v === null) {
                errors.salePriceEur = "Prezzo promo non valido";
            } else if (priceCents !== null && v >= priceCents) {
                errors.salePriceEur = "Il prezzo promo deve essere inferiore al prezzo di listino";
            } else {
                salePriceCents = v;
            }
        } else {
            salePriceClear = true;
        }

        if (form.saleEnabled && !saleRaw) {
            errors.salePriceEur = "Inserisci un prezzo promo oppure disattiva la promozione";
        }

        const imageUrl = String(form.imageUrl || "").trim();

        if (imageUrl && !isValidProductMediaUrl(imageUrl)) {
            errors.imageUrl =
                "L'immagine deve essere un URL https di cdn.qbeautyshop.it con estensione .jpg, .jpeg, .png, .webp, .avif o .gif";
        }

        const galleryUrls = normalizeUrlLines(form.galleryImageUrlsText);

        if (galleryUrls.length > MAX_GALLERY_IMAGES) {
            errors.galleryImageUrlsText = `Massimo ${MAX_GALLERY_IMAGES} immagini nella gallery`;
        } else if (galleryUrls.some((u) => !isValidProductMediaUrl(u))) {
            errors.galleryImageUrlsText =
                "Ogni URL gallery deve essere https, su cdn.qbeautyshop.it, e con estensione .jpg, .jpeg, .png, .webp, .avif o .gif";
        }

        setFormErrors(errors);

        return {
            ok: Object.keys(errors).length === 0,
            priceCents,
            pivaPriceCents,
            compareAtPriceCents,
            compareAtClear,

            saleEnabled: !!form.saleEnabled,
            salePriceCents,
            salePriceClear,
            saleBlocksCustomerDiscounts: !!form.saleBlocksCustomerDiscounts,
            saleBlocksCoupons: !!form.saleBlocksCoupons,

            stockQty: Math.trunc(stock),
            sortOrder: Math.trunc(sortOrder),
            galleryUrls,
        };
    }


    async function handleCreateOrUpdate(e) {
        e.preventDefault();
        setErrMsg("");

        const {
            ok,
            priceCents,
            pivaPriceCents,
            compareAtPriceCents,
            compareAtClear,

            saleEnabled,
            salePriceCents,
            salePriceClear,
            saleBlocksCustomerDiscounts,
            saleBlocksCoupons,

            stockQty,
            sortOrder,
            galleryUrls,
        } = validateForm();
        if (!ok) return;

        const howTo = String(form.howToText || "")
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean);

        const ingredients = String(form.ingredientsText || "")
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean);

        const badgePayloadForUpdate = {
            enabled: !!form.badgeEnabled,
            privateText: String(form.badgePrivateText || "").trim() || null,
            pivaText: String(form.badgePivaText || "").trim() || null,
            bgColor: String(form.badgeBgColor || "").trim() || null,
            textColor: String(form.badgeTextColor || "").trim() || null,
        };

        const shouldSendBadgeOnCreate =
            badgePayloadForUpdate.enabled ||
            badgePayloadForUpdate.privateText ||
            badgePayloadForUpdate.pivaText ||
            badgePayloadForUpdate.bgColor ||
            badgePayloadForUpdate.textColor;

        const badgePayloadForCreate = shouldSendBadgeOnCreate ? badgePayloadForUpdate : undefined;

        setLoading(true);
        try {
            if (mode === "create") {
                await apiFetch(`/api/products`, {
                    method: "POST",
                    body: JSON.stringify({
                        productId: String(form.productId).trim(),
                        name: String(form.name).trim(),
                        priceCents,
                        ...(formHasDedicatedPivaPrice ? { pivaPriceCents } : {}),

                        ...(compareAtPriceCents !== undefined ? { compareAtPriceCents } : {}),

                        saleEnabled,
                        ...(salePriceCents !== undefined ? { salePriceCents } : {}),
                        saleBlocksCustomerDiscounts,
                        saleBlocksCoupons,


                        stockQty: formHasDedicatedPivaPrice ? 0 : stockQty,
                        sortOrder,
                        isActive: !!form.isActive,


                        imageUrl: String(form.imageUrl || "").trim() || undefined,
                        galleryImageUrls: galleryUrls.length ? galleryUrls : undefined,
                        shortDesc: String(form.shortDesc || "").trim() || undefined,
                        description: String(form.description || "").trim() || undefined,
                        howTo,
                        ingredients,
                        badge: badgePayloadForCreate,
                    }),

                });
            } else {
                await apiFetch(`/api/products/${encodeURIComponent(editingId)}`, {
                    method: "PATCH",
                    body: JSON.stringify({
                        name: String(form.name).trim(),
                        priceCents,
                        ...(formHasDedicatedPivaPrice ? { pivaPriceCents } : {}),
                        compareAtPriceCents: compareAtClear ? null : compareAtPriceCents,

                        saleEnabled,
                        salePriceCents: salePriceClear ? null : salePriceCents,
                        saleBlocksCustomerDiscounts,
                        saleBlocksCoupons,

                        ...(!formHasDedicatedPivaPrice ? { stockQty } : {}),
                        sortOrder,
                        isActive: !!form.isActive,

                        imageUrl: String(form.imageUrl || "").trim() || null,
                        galleryImageUrls: galleryUrls.length ? galleryUrls : null,
                        shortDesc: String(form.shortDesc || "").trim() || null,
                        description: String(form.description || "").trim() || null,
                        howTo,
                        ingredients,
                        badge: badgePayloadForUpdate,
                    }),

                });
            }

            resetForm();
            await loadProducts();
        } catch (e2) {
            const payloadErrors = e2?.payload?.errors;
            if (payloadErrors && typeof payloadErrors === "object") {
                const mapped = {};
                if (payloadErrors.productId) mapped.productId = payloadErrors.productId;
                if (payloadErrors.name) mapped.name = payloadErrors.name;
                if (payloadErrors.priceCents) mapped.priceEur = payloadErrors.priceCents;
                if (payloadErrors.pivaPriceCents) {
                    mapped.pivaPriceEur = payloadErrors.pivaPriceCents;
                }
                if (payloadErrors.stockQty) mapped.stockQty = payloadErrors.stockQty;
                if (payloadErrors.sortOrder) mapped.sortOrder = payloadErrors.sortOrder;
                if (payloadErrors.imageUrl) mapped.imageUrl = payloadErrors.imageUrl;
                if (payloadErrors.galleryImageUrls) mapped.galleryImageUrlsText = payloadErrors.galleryImageUrls;
                if (payloadErrors.howTo) mapped.howToText = payloadErrors.howTo;
                if (payloadErrors.ingredients) mapped.ingredientsText = payloadErrors.ingredients;
                if (payloadErrors.compareAtPriceCents) mapped.compareAtPriceEur = payloadErrors.compareAtPriceCents;
                if (payloadErrors.salePriceCents) mapped.salePriceEur = payloadErrors.salePriceCents;
                if (payloadErrors.badge) mapped.badge = payloadErrors.badge; setFormErrors((prev) => ({ ...prev, ...mapped }));
            }
            setErrMsg(e2.message || "Errore salvataggio");
        } finally {
            setLoading(false);
        }
    }

    async function deactivate(p) {
        setErrMsg("");
        setLoading(true);
        try {
            await apiFetch(`/api/products/${encodeURIComponent(p.productId || p._id)}`, {
                method: "DELETE",
            });
            await loadProducts();
        } catch (e) {
            setErrMsg(e.message || "Errore disattivazione");
        } finally {
            setLoading(false);
        }
    }

    async function activate(p) {
        setErrMsg("");
        setLoading(true);
        try {
            await apiFetch(`/api/products/${encodeURIComponent(p.productId || p._id)}`, {
                method: "PATCH",
                body: JSON.stringify({ isActive: true }),
            });
            await loadProducts();
        } catch (e) {
            setErrMsg(e.message || "Errore attivazione");
        } finally {
            setLoading(false);
        }
    }

    async function hardDelete(p) {
        const id = p.productId || p._id;

        const ok = window.confirm(
            `Eliminare DEFINITIVAMENTE questo prodotto?\n\n${p.productId} - ${p.name}\n\nAzione irreversibile.`
        );
        if (!ok) return;

        setErrMsg("");
        setLoading(true);
        try {
            await apiFetch(`/api/products/${encodeURIComponent(id)}/hard`, {
                method: "DELETE",
            });
            await loadProducts();
            resetForm();
        } catch (e) {
            setErrMsg(e.message || "Errore eliminazione definitiva");
        } finally {
            setLoading(false);
        }
    }


    return (
        <div>
            <div className="d-flex align-items-center justify-content-between mb-3">
                <h3 className="m-0">Prodotti</h3>
                <div className="text-muted">
                    Totale: <b>{total}</b>
                </div>
            </div>

            {errMsg ? (
                <div className="alert alert-danger">{errMsg}</div>
            ) : null}

            {/* Search + pagination */}
            <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
                <input
                    className="form-control"
                    style={{ maxWidth: 320 }}
                    placeholder="Cerca per nome o productId..."
                    value={q}
                    onChange={(e) => {
                        setPage(1);
                        setQ(e.target.value);
                    }}
                />

                <div className="ms-auto d-flex gap-2 align-items-center">
                    <button
                        className="btn btn-outline-secondary"
                        disabled={loading || !canGoPrev}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                        Prev
                    </button>

                    <div className="text-muted">
                        Pagina <b>{page}</b> / {pages}
                    </div>

                    <button
                        className="btn btn-outline-secondary"
                        disabled={loading || !canGoNext}
                        onClick={() => setPage((p) => Math.min(pages, p + 1))}
                    >
                        Next
                    </button>
                </div>
            </div>

            {/* Form create/edit */}
            <div className="card mb-4">
                <div className="card-body">
                    <div className="d-flex align-items-center justify-content-between mb-3">
                        <h5 className="m-0">
                            {mode === "create" ? "Crea prodotto" : `Modifica prodotto: ${form.productId}`}
                        </h5>
                        {mode === "edit" ? (
                            <button className="btn btn-sm btn-outline-secondary" onClick={resetForm}>
                                Annulla modifica
                            </button>
                        ) : null}
                    </div>

                    <form onSubmit={handleCreateOrUpdate} className="row g-3">
                        <div className="col-md-4">
                            <label className="form-label">productId</label>
                            <input
                                className={`form-control ${formErrors.productId ? "is-invalid" : ""}`}
                                value={form.productId}
                                disabled={mode === "edit"}
                                onChange={(e) => setForm((f) => ({ ...f, productId: e.target.value }))}
                            />
                            {formErrors.productId ? <div className="invalid-feedback">{formErrors.productId}</div> : null}
                            {mode === "edit" ? (
                                <div className="form-text">Non modificabile.</div>
                            ) : null}
                        </div>

                        <div className="col-md-4">
                            <label className="form-label">Nome</label>
                            <input
                                className={`form-control ${formErrors.name ? "is-invalid" : ""}`}
                                value={form.name}
                                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                            />
                            {formErrors.name ? <div className="invalid-feedback">{formErrors.name}</div> : null}
                        </div>


                        <div className="col-md-2">
                            <label className="form-label">Stock</label>
                            <input
                                type="number"
                                min={0}
                                disabled={formHasDedicatedPivaPrice}
                                className={`form-control ${formErrors.stockQty ? "is-invalid" : ""}`}
                                value={
                                    formHasDedicatedPivaPrice
                                        ? allActiveProducts === null
                                            ? ""
                                            : String(formIsSet ? calculatedSetStock : calculatedKitStock)
                                        : form.stockQty
                                }
                                onChange={(e) =>
                                    setForm((f) => ({ ...f, stockQty: e.target.value }))
                                }
                            />
                            {formErrors.stockQty ? (
                                <div className="invalid-feedback">{formErrors.stockQty}</div>
                            ) : null}
                            {formHasDedicatedPivaPrice ? (
                                <div className="form-text">
                                    {allActiveProducts === null
                                        ? "Giacenze non disponibili o in caricamento."
                                        : "Calcolato automaticamente dalle giacenze dei prodotti singoli."}
                                </div>
                            ) : null}
                        </div>


                        <div className="col-md-2">
                            <label className="form-label">Ordine (sortOrder)</label>
                            <input
                                type="number"
                                min={0}
                                className={`form-control ${formErrors.sortOrder ? "is-invalid" : ""}`}
                                value={form.sortOrder}
                                onChange={(e) => setForm((f) => ({ ...f, sortOrder: e.target.value }))}
                            />
                            {formErrors.sortOrder ? <div className="invalid-feedback">{formErrors.sortOrder}</div> : null}
                            <div className="form-text">Numero più basso = più in alto in Home.</div>
                        </div>

                        <div className="col-md-2">
                            <label className="form-label">
                                {formHasDedicatedPivaPrice ? "Prezzo privati (EUR)" : "Prezzo (EUR)"}
                            </label>
                            <input
                                className={`form-control ${formErrors.priceEur ? "is-invalid" : ""}`}
                                placeholder="es. 12,90"
                                value={form.priceEur}
                                onChange={(e) => setForm((f) => ({ ...f, priceEur: e.target.value }))}
                            />
                            {formErrors.priceEur ? <div className="invalid-feedback">{formErrors.priceEur}</div> : null}
                        </div>


                        {formHasDedicatedPivaPrice ? (
                            <div className="col-md-2">
                                <label className="form-label">Prezzo P.IVA (EUR)</label>

                                <input
                                    className={`form-control ${formErrors.pivaPriceEur ? "is-invalid" : ""}`}
                                    placeholder="es. 54,00"
                                    value={form.pivaPriceEur}
                                    onChange={(e) =>
                                        setForm((f) => ({ ...f, pivaPriceEur: e.target.value }))
                                    }
                                />

                                {formErrors.pivaPriceEur ? (
                                    <div className="invalid-feedback">
                                        {formErrors.pivaPriceEur}
                                    </div>
                                ) : (
                                    <div className="form-text">
                                        Prezzo dedicato alle P.IVA, senza ulteriore sconto del 15%.
                                    </div>
                                )}
                            </div>
                        ) : null}


                        <div className="col-md-2">
                            <label className="form-label">Prezzo originale (EUR)</label>
                            <input
                                className={`form-control ${formErrors.compareAtPriceEur ? "is-invalid" : ""}`}
                                placeholder="es. 79,90"
                                value={form.compareAtPriceEur}
                                onChange={(e) => setForm((f) => ({ ...f, compareAtPriceEur: e.target.value }))}
                            />
                            {formErrors.compareAtPriceEur ? (
                                <div className="invalid-feedback">{formErrors.compareAtPriceEur}</div>
                            ) : null}
                        </div>

                        <div className="col-12">
                            <hr className="my-2" />
                            <h6 className="m-0">Promozione prodotto</h6>
                            <div className="text-muted" style={{ fontSize: 13 }}>
                                Gestisce il prezzo promo per clienti privati e P.IVA. I partner restano esclusi da questa logica.
                            </div>
                        </div>

                        <div className="col-12">
                            <div className="form-check">
                                <input
                                    className="form-check-input"
                                    type="checkbox"
                                    checked={!!form.saleEnabled}
                                    onChange={(e) => {
                                        const checked = e.target.checked;

                                        setForm((f) => ({
                                            ...f,
                                            saleEnabled: checked,

                                            ...(checked
                                                ? {}
                                                : {
                                                    salePriceEur: "",
                                                    saleBlocksCustomerDiscounts: true,
                                                    saleBlocksCoupons: true,
                                                }),
                                        }));
                                    }}
                                    id="saleEnabled"
                                />
                                <label className="form-check-label" htmlFor="saleEnabled">
                                    Attiva prezzo promozionale
                                </label>
                            </div>

                            <div className="form-text">
                                Se attivo, privati e P.IVA vedranno il prezzo promo. I partner continueranno a usare il prezzo di listino.
                            </div>
                        </div>

                        {form.saleEnabled ? (
                            <>
                                <div className="col-md-3">
                                    <label className="form-label">Prezzo promo (EUR)</label>
                                    <input
                                        className={`form-control ${formErrors.salePriceEur ? "is-invalid" : ""}`}
                                        placeholder="es. 19,90"
                                        value={form.salePriceEur}
                                        onChange={(e) => setForm((f) => ({ ...f, salePriceEur: e.target.value }))}
                                    />
                                    {formErrors.salePriceEur ? (
                                        <div className="invalid-feedback">{formErrors.salePriceEur}</div>
                                    ) : (
                                        <div className="form-text">
                                            Deve essere inferiore al prezzo di listino.
                                        </div>
                                    )}
                                </div>

                                <div className="col-md-4">
                                    <div className="form-check mt-md-4 pt-md-2">
                                        <input
                                            className="form-check-input"
                                            type="checkbox"
                                            checked={!!form.saleBlocksCustomerDiscounts}
                                            onChange={(e) => setForm((f) => ({ ...f, saleBlocksCustomerDiscounts: e.target.checked }))}
                                            id="saleBlocksCustomerDiscounts"
                                        />
                                        <label className="form-check-label" htmlFor="saleBlocksCustomerDiscounts">
                                            Blocca sconti automatici clienti
                                        </label>
                                    </div>

                                    <div className="form-text">
                                        Blocca gli sconti primo acquisto -10% e P.IVA -15%. Gli sconti quantità -25% e Partner -30% rimangono attivi.
                                    </div>
                                </div>

                                <div className="col-md-4">
                                    <div className="form-check mt-md-4 pt-md-2">
                                        <input
                                            className="form-check-input"
                                            type="checkbox"
                                            checked={!!form.saleBlocksCoupons}
                                            onChange={(e) => setForm((f) => ({ ...f, saleBlocksCoupons: e.target.checked }))}
                                            id="saleBlocksCoupons"
                                        />
                                        <label className="form-check-label" htmlFor="saleBlocksCoupons">
                                            Blocca coupon promozionali
                                        </label>
                                    </div>

                                    <div className="form-text">
                                        Blocca i coupon creati dal pannello admin su questo prodotto.
                                    </div>
                                </div>
                            </>
                        ) : null}

                        <div className="col-12 mt-4">
                            <hr className="my-2" />
                            <h6 className="m-0">Immagini prodotto</h6>
                            <div className="text-muted" style={{ fontSize: 13 }}>
                                Inserisci l’immagine principale e le immagini gallery mostrate nella scheda prodotto.
                            </div>
                        </div>

                        <div className="col-md-6">
                            <label className="form-label">Immagine (URL Cloudflare)</label>
                            <input
                                className={`form-control ${formErrors.imageUrl ? "is-invalid" : ""}`}
                                placeholder="https://cdn.qbeautyshop.it/..."
                                value={form.imageUrl}
                                onChange={(e) => setForm((f) => ({ ...f, imageUrl: e.target.value }))}
                            />
                            {formErrors.imageUrl ? (
                                <div className="invalid-feedback">{formErrors.imageUrl}</div>
                            ) : (
                                <div className="form-text">
                                    Accettati solo URL https di cdn.qbeautyshop.it con estensione immagine supportata.
                                </div>
                            )}
                        </div>

                        <div className="col-12">
                            <label className="form-label">Gallery immagini dettaglio (una riga = un URL)</label>
                            <textarea
                                className={`form-control ${formErrors.galleryImageUrlsText ? "is-invalid" : ""}`}
                                rows={4}
                                placeholder={"https://...\nhttps://...\nhttps://..."}
                                value={form.galleryImageUrlsText}
                                onChange={(e) => setForm((f) => ({ ...f, galleryImageUrlsText: e.target.value }))}
                            />
                            {formErrors.galleryImageUrlsText ? (
                                <div className="invalid-feedback">{formErrors.galleryImageUrlsText}</div>
                            ) : (
                                <div className="form-text">
                                    Una riga = un URL. Massimo {MAX_GALLERY_IMAGES} immagini. Accettati solo URL https di cdn.qbeautyshop.it.
                                </div>
                            )}
                        </div>

                        <div className="col-md-6">
                            <label className="form-label">Short description</label>
                            <input
                                className="form-control"
                                value={form.shortDesc}
                                onChange={(e) => setForm((f) => ({ ...f, shortDesc: e.target.value }))}
                            />
                        </div>

                        <div className="col-12">
                            <label className="form-label">Descrizione</label>
                            <textarea
                                className="form-control"
                                rows={4}
                                value={form.description}
                                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                            />
                        </div>

                        <div className="col-md-6">
                            <label className="form-label">Come si usa (una riga = uno step)</label>
                            <textarea
                                className="form-control"
                                rows={5}
                                value={form.howToText}
                                onChange={(e) => setForm((f) => ({ ...f, howToText: e.target.value }))}
                            />
                        </div>

                        <div className="col-md-6">
                            <label className="form-label">Ingredienti (una riga = un ingrediente)</label>
                            <textarea
                                className="form-control"
                                rows={5}
                                value={form.ingredientsText}
                                onChange={(e) => setForm((f) => ({ ...f, ingredientsText: e.target.value }))}
                            />
                        </div>

                        <div className="col-12">
                            <hr className="my-2" />
                            <h6 className="m-0">Badge promo (card prodotto)</h6>
                            <div className="text-muted" style={{ fontSize: 13 }}>
                                Se disabilitato o testo vuoto per il tipo utente, il badge non verrà mostrato.
                            </div>
                            {formErrors.badge ? (
                                <div className="alert alert-danger mt-2 mb-0">{formErrors.badge}</div>
                            ) : null}
                        </div>

                        <div className="col-12">
                            <div className="form-check">
                                <input
                                    className="form-check-input"
                                    type="checkbox"
                                    checked={!!form.badgeEnabled}
                                    onChange={(e) => setForm((f) => ({ ...f, badgeEnabled: e.target.checked }))}
                                    id="badgeEnabled"
                                />
                                <label className="form-check-label" htmlFor="badgeEnabled">
                                    Mostra badge promo nella card prodotto
                                </label>
                            </div>

                            <div className="form-text">
                                Se disattivato, il badge non verrà mostrato nello shop anche se i testi sono compilati.
                            </div>
                        </div>

                        <div className="col-md-5">
                            <label className="form-label">Testo PRIVATO / guest</label>
                            <input
                                className="form-control"
                                placeholder="es. -10% OGGI"
                                value={form.badgePrivateText}
                                onChange={(e) => setForm((f) => ({ ...f, badgePrivateText: e.target.value }))}
                            />
                        </div>

                        <div className="col-md-5">
                            <label className="form-label">Testo P.IVA</label>
                            <input
                                className="form-control"
                                placeholder="es. SCONTO RIVENDITORI"
                                value={form.badgePivaText}
                                onChange={(e) => setForm((f) => ({ ...f, badgePivaText: e.target.value }))}
                            />
                        </div>

                        <div className="col-md-3">
                            <label className="form-label">Badge BG (opzionale)</label>
                            <input
                                className="form-control"
                                placeholder="es. #ff2d2d"
                                value={form.badgeBgColor}
                                onChange={(e) => setForm((f) => ({ ...f, badgeBgColor: e.target.value }))}
                            />
                        </div>

                        <div className="col-md-3">
                            <label className="form-label">Badge Text (opzionale)</label>
                            <input
                                className="form-control"
                                placeholder="es. #ffffff"
                                value={form.badgeTextColor}
                                onChange={(e) => setForm((f) => ({ ...f, badgeTextColor: e.target.value }))}
                            />
                        </div>



                        <div className="col-12">
                            <div className="form-check">
                                <input
                                    className="form-check-input"
                                    type="checkbox"
                                    checked={!!form.isActive}
                                    onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
                                    id="isActive"
                                />
                                <label className="form-check-label" htmlFor="isActive">
                                    Prodotto visibile nello shop
                                </label>
                            </div>

                            <div className="form-text">
                                Se disattivato, il prodotto resta salvato in admin ma non viene mostrato nello shop.
                            </div>
                        </div>

                        <div className="col-12 d-flex gap-2">
                            <button className="btn btn-primary" disabled={loading}>
                                {mode === "create" ? "Crea" : "Salva"}
                            </button>
                            <button type="button" className="btn btn-outline-secondary" disabled={loading} onClick={resetForm}>
                                Reset
                            </button>
                        </div>
                    </form>
                </div>
            </div>

            {/* Table */}
            <div className="table-responsive">
                <table className="table align-middle w-100 mb-0">
                    <thead>
                        <tr>
                            <th style={{ width: "36%", padding: "14px 18px 14px 6px" }}>Nome</th>
                            <th className="text-nowrap" style={{ padding: "14px 18px" }}>Prezzo</th>
                            <th className="text-nowrap" style={{ padding: "14px 18px" }}>Stock</th>
                            <th className="text-nowrap" style={{ padding: "14px 18px" }}>Ordine</th>
                            <th className="text-nowrap" style={{ padding: "14px 18px" }}>Visibile shop</th>
                            <th style={{ width: "28%", padding: "14px 6px 14px 18px" }}>Azioni</th>
                        </tr>
                    </thead>

                    <tbody>
                        {products.map((p) => (
                            <tr key={p._id || p.productId}>
                                <td style={{ padding: "14px 18px 14px 6px" }}>{p.name}</td>

                                <td className="text-nowrap" style={{ padding: "14px 18px" }}>
                                    <div>{formatEURFromCents(p.priceCents)}</div>

                                    {p.saleEnabled && p.salePriceCents != null ? (
                                        <div className="text-success" style={{ fontSize: 13 }}>
                                            Promo: {formatEURFromCents(p.salePriceCents)}
                                        </div>
                                    ) : null}
                                </td>

                                <td className="text-nowrap" style={{ padding: "14px 18px" }}>
                                    <code>
                                        {hasDedicatedBundlePricing(p.productId || p.id)
                                            ? allActiveProducts === null
                                                ? "—"
                                                : getCalculatedBundleStock(
                                                    allActiveProducts,
                                                    p.productId || p.id
                                                )
                                            : (p.stockQty ?? 0)}
                                    </code>
                                </td>

                                <td className="text-nowrap" style={{ padding: "14px 18px" }}>
                                    <code>{p.sortOrder ?? 9999}</code>
                                </td>

                                <td className="text-nowrap" style={{ padding: "14px 18px" }}>
                                    {p.isActive ? "✅" : "⛔️"}
                                </td>

                                <td style={{ padding: "14px 6px 14px 18px" }}>
                                    <div className="d-flex gap-2 flex-wrap align-items-center">
                                        <button
                                            className="btn btn-sm btn-outline-primary"
                                            onClick={() => startEdit(p)}
                                            disabled={loading}
                                        >
                                            Modifica
                                        </button>

                                        {p.isActive ? (
                                            <button
                                                className="btn btn-sm btn-outline-danger"
                                                onClick={() => deactivate(p)}
                                                disabled={loading}
                                            >
                                                Disattiva
                                            </button>
                                        ) : (
                                            <button
                                                className="btn btn-sm btn-outline-success"
                                                onClick={() => activate(p)}
                                                disabled={loading}
                                            >
                                                Attiva
                                            </button>
                                        )}

                                        {!p.isActive ? (
                                            <button
                                                className="btn btn-sm btn-danger"
                                                onClick={() => hardDelete(p)}
                                                disabled={loading}
                                            >
                                                Elimina
                                            </button>
                                        ) : null}
                                    </div>
                                </td>
                            </tr>
                        ))}

                        {!loading && products.length === 0 ? (
                            <tr>
                                <td colSpan={6} className="text-muted py-4">
                                    Nessun prodotto trovato.
                                </td>
                            </tr>
                        ) : null}
                    </tbody>
                </table>
            </div>

            {loading ? <div className="text-muted mt-3">Caricamento...</div> : null}
        </div>
    );
}
