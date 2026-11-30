import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../shop/context/AuthContext";

function eurosToCents(eurString) {
    const raw = String(eurString ?? "").trim().replace(",", ".");
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n * 100);
}

function centsToEurString(cents) {
    return String(((Number(cents || 0) / 100) || 0).toFixed(2)).replace(".", ",");
}

function formatDate(value) {
    try {
        return new Date(value).toLocaleString("it-IT", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        });
    } catch {
        return "—";
    }
}

function localDateTimeToIso(value) {
    if (!value) return null;

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return null;
    }

    return date.toISOString();
}

function isoToLocalDateTime(value) {
    if (!value) return "";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "";
    }

    const pad = (number) => String(number).padStart(2, "0");

    return [
        date.getFullYear(),
        "-",
        pad(date.getMonth() + 1),
        "-",
        pad(date.getDate()),
        "T",
        pad(date.getHours()),
        ":",
        pad(date.getMinutes()),
    ].join("");
}

export default function AdminCoupons() {
    const navigate = useNavigate();
    const { authFetch } = useAuth();

    const [loading, setLoading] = useState(false);
    const [errMsg, setErrMsg] = useState("");

    const [coupons, setCoupons] = useState([]);
    const [page, setPage] = useState(1);
    const [limit] = useState(20);
    const [pages, setPages] = useState(1);
    const [total, setTotal] = useState(0);
    const [q, setQ] = useState("");

    const [products, setProducts] = useState([]);
    const [productsLoading, setProductsLoading] = useState(false);
    const [productsErr, setProductsErr] = useState("");

    const [mode, setMode] = useState("create");
    const [editingId, setEditingId] = useState(null);

    const [rulesMixedWarning, setRulesMixedWarning] = useState("");

    const [form, setForm] = useState({
        code: "",
        name: "",
        isActive: true,
        startsAt: "",
        endsAt: "",
        maxUses: "",

        discountType: "percent",
        discountValue: "10",

        combinableWithFirstPurchaseDiscount: true,
        combinableWithPivaDiscount: true,

        selectedProductIds: [],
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
                const next = encodeURIComponent("/admin/coupons");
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

    async function loadCoupons() {
        setErrMsg("");
        setLoading(true);
        try {
            const data = await apiFetch(`/api/coupons/admin?${queryString}`, { method: "GET" });
            setCoupons(data.coupons || []);
            setPage(data.page || 1);
            setPages(data.pages || 1);
            setTotal(data.total || 0);
        } catch (e) {
            setErrMsg(e.message || "Errore caricamento coupons");
        } finally {
            setLoading(false);
        }
    }

    async function loadProducts() {
        setProductsErr("");
        setProductsLoading(true);
        try {
            const data = await apiFetch(`/api/products/admin?page=1&limit=500`, { method: "GET" });
            setProducts(data.products || []);
        } catch (e) {
            setProducts([]);
            setProductsErr(e.message || "Errore caricamento prodotti");
        } finally {
            setProductsLoading(false);
        }
    }

    useEffect(() => {
        loadCoupons();
    }, [queryString]);

    useEffect(() => {
        loadProducts();
    }, []);

    const selectedSet = useMemo(() => new Set(form.selectedProductIds || []), [form.selectedProductIds]);
    const selectedCount = (form.selectedProductIds || []).length;

    const productsById = useMemo(() => {
        const map = new Map();

        (products || []).forEach((product) => {
            const mongoId = String(product?._id || "").trim();
            const productId = String(product?.productId || "").trim();

            if (mongoId) map.set(mongoId, product);
            if (productId) map.set(productId, product);
        });

        return map;
    }, [products]);

    function getCouponRuleProductLabel(rule) {
        const productValue = rule?.productId;

        if (productValue && typeof productValue === "object") {
            return (
                productValue.name ||
                productValue.productId ||
                String(productValue._id || "").trim()
            );
        }

        const productId = String(productValue || "").trim();
        const product = productsById.get(productId);

        return product?.name || product?.productId || productId || "Prodotto";
    }

    function renderCouponActiveOn(coupon) {
        const rules = Array.isArray(coupon?.rules) ? coupon.rules : [];

        if (!rules.length) return "Nessun prodotto associato";

        const labels = rules
            .map(getCouponRuleProductLabel)
            .filter(Boolean);

        const uniqueLabels = [...new Set(labels)];

        return uniqueLabels.length ? uniqueLabels.join(" · ") : "Nessun prodotto associato";
    }

    function renderCouponDiscount(coupon) {
        const rules = Array.isArray(coupon?.rules) ? coupon.rules : [];

        if (!rules.length) return "—";

        const discounts = rules.map((rule) => {
            const type = String(rule?.type || "").trim();
            const value = Number(rule?.value);

            if (!Number.isFinite(value)) return null;

            if (type === "percent") {
                return {
                    key: `percent-${value}`,
                    label: `-${value.toLocaleString("it-IT")}%`,
                };
            }

            if (type === "fixed") {
                return {
                    key: `fixed-${value}`,
                    label: `-${(value / 100).toLocaleString("it-IT", {
                        style: "currency",
                        currency: "EUR",
                    })} per unità`,
                };
            }

            return null;
        }).filter(Boolean);

        const uniqueDiscounts = [
            ...new Map(
                discounts.map((discount) => [discount.key, discount])
            ).values(),
        ];

        if (!uniqueDiscounts.length) return "—";

        if (uniqueDiscounts.length === 1) {
            return uniqueDiscounts[0].label;
        }

        return uniqueDiscounts
            .map((discount) => discount.label)
            .join(" · ");
    }

    const manualCoupons = useMemo(
        () => (coupons || []).filter((c) => !c?.isRewardCoupon),
        [coupons]
    );

    const rewardCoupons = useMemo(
        () => (coupons || []).filter((c) => !!c?.isRewardCoupon),
        [coupons]
    );

    function resetForm() {
        setMode("create");
        setEditingId(null);
        setRulesMixedWarning("");
        setForm({
            code: "",
            name: "",
            isActive: true,
            startsAt: "",
            endsAt: "",
            maxUses: "",
            discountType: "percent",
            discountValue: "10",
            combinableWithFirstPurchaseDiscount: true,
            combinableWithPivaDiscount: true,
            selectedProductIds: [],
        });
        setFormErrors({});
        setErrMsg("");
    }

    function startEdit(c) {
        setMode("edit");
        setEditingId(c._id);
        setRulesMixedWarning("");

        const startsAt = isoToLocalDateTime(c.startsAt);
        const endsAt = isoToLocalDateTime(c.endsAt);

        const rules = Array.isArray(c.rules) ? c.rules : [];
        const selectedProductIds = rules
            .map((r) => {
                const rawId = String(r?.productId?._id || r?.productId || "").trim();
                const product = productsById.get(rawId);

                return String(product?._id || rawId).trim();
            })
            .filter(Boolean);

        let discountType = "percent";
        let discountValue = "10";

        if (rules.length) {
            const firstType = String(rules[0].type || "percent");
            const firstValue = rules[0].value;

            const allSame = rules.every((r) => String(r.type || "") === firstType && r.value === firstValue);

            discountType = firstType === "fixed" ? "fixed" : "percent";
            discountValue = discountType === "fixed" ? centsToEurString(firstValue) : String(firstValue ?? "");

            if (!allSame) {
                setRulesMixedWarning(
                    "⚠️ Questo coupon aveva regole con valori diversi tra prodotti. Salvando, verranno uniformate col valore impostato qui."
                );
            }
        }

        setForm({
            code: c.code || "",
            name: c.name || "",
            isActive: !!c.isActive,
            startsAt,
            endsAt,
            maxUses: c?.maxUses != null ? String(c.maxUses) : "",
            discountType,
            discountValue,

            combinableWithFirstPurchaseDiscount:
                c.combinableWithFirstPurchaseDiscount !== false,

            combinableWithPivaDiscount:
                c.combinableWithPivaDiscount !== false,

            selectedProductIds,
        });

        setFormErrors({});
        setErrMsg("");
    }

    function toggleProduct(pid, enabled) {
        const productId = String(pid || "").trim();
        if (!productId) return;

        setForm((f) => {
            const cur = Array.isArray(f.selectedProductIds) ? f.selectedProductIds : [];
            const exists = cur.includes(productId);

            if (enabled && !exists) return { ...f, selectedProductIds: [...cur, productId] };
            if (!enabled && exists) return { ...f, selectedProductIds: cur.filter((x) => x !== productId) };
            return f;
        });
    }

    function validateForm() {
        const errors = {};

        const code = String(form.code || "").trim().toUpperCase();
        if (!code) errors.code = "Codice richiesto";
        else if (!/^[A-Z0-9_-]{3,32}$/.test(code)) errors.code = "3-32, solo A-Z/0-9/_/-";

        const startsAtRaw = String(form.startsAt || "").trim();
        const endsAtRaw = String(form.endsAt || "").trim();
        const maxUsesRaw = String(form.maxUses || "").trim();

        if (startsAtRaw && Number.isNaN(new Date(startsAtRaw).getTime())) errors.startsAt = "Data inizio non valida";
        if (endsAtRaw && Number.isNaN(new Date(endsAtRaw).getTime())) errors.endsAt = "Data fine non valida";
        if (startsAtRaw && endsAtRaw && new Date(endsAtRaw).getTime() < new Date(startsAtRaw).getTime()) {
            errors.endsAt = "Deve essere >= startsAt";
        }

        let parsedMaxUses = null;
        if (maxUsesRaw) {
            const n = Number(maxUsesRaw);
            if (!Number.isInteger(n) || n < 1) errors.maxUses = "Inserisci un intero >= 1 oppure lascia vuoto";
            else parsedMaxUses = n;
        }

        const discountType = String(form.discountType || "").trim();
        if (discountType !== "percent" && discountType !== "fixed") errors.discountType = "Tipo non valido";

        const valRaw = String(form.discountValue ?? "").trim();
        if (!valRaw) errors.discountValue = "Valore richiesto";

        let parsedValue = null;

        if (!errors.discountType && !errors.discountValue) {
            if (discountType === "percent") {
                const n = Number(valRaw.replace(",", "."));
                if (!Number.isFinite(n) || n <= 0 || n > 100) errors.discountValue = "1..100";
                else parsedValue = n;
            } else {
                const cents = eurosToCents(valRaw);
                if (cents == null || cents <= 0) errors.discountValue = "EUR non valido";
                else parsedValue = cents;
            }
        }

        const selected = Array.isArray(form.selectedProductIds) ? form.selectedProductIds : [];
        if (!selected.length) errors.rules = "Seleziona almeno un prodotto";

        const rulesOut =
            selected.length && parsedValue != null && (discountType === "percent" || discountType === "fixed")
                ? selected.map((productId) => ({ productId, type: discountType, value: parsedValue }))
                : [];

        const merged = { ...errors };
        setFormErrors(merged);

        return {
            ok: Object.keys(merged).length === 0,
            payload: {
                code,
                name: String(form.name || "").trim() || null,
                isActive: !!form.isActive,
                startsAt: startsAtRaw
                    ? localDateTimeToIso(startsAtRaw)
                    : null,

                endsAt: endsAtRaw
                    ? localDateTimeToIso(endsAtRaw)
                    : null,
                maxUses: parsedMaxUses,

                combinableWithFirstPurchaseDiscount:
                    !!form.combinableWithFirstPurchaseDiscount,

                combinableWithPivaDiscount:
                    !!form.combinableWithPivaDiscount,

                rules: rulesOut,
            },
        };
    }

    async function handleCreateOrUpdate(e) {
        e.preventDefault();
        setErrMsg("");

        const { ok, payload } = validateForm();
        if (!ok) return;

        setLoading(true);
        try {
            if (mode === "create") {
                await apiFetch(`/api/coupons/admin`, {
                    method: "POST",
                    body: JSON.stringify(payload),
                });
            } else {
                await apiFetch(`/api/coupons/admin/${encodeURIComponent(editingId)}`, {
                    method: "PATCH",
                    body: JSON.stringify(payload),
                });
            }

            resetForm();
            await loadCoupons();
        } catch (e2) {
            const payloadErrors = e2?.payload?.errors;
            if (payloadErrors && typeof payloadErrors === "object") {
                const mapped = {};
                if (payloadErrors.code) mapped.code = payloadErrors.code;
                if (payloadErrors.startsAt) mapped.startsAt = payloadErrors.startsAt;
                if (payloadErrors.endsAt) mapped.endsAt = payloadErrors.endsAt;
                if (payloadErrors.maxUses) mapped.maxUses = payloadErrors.maxUses;
                if (payloadErrors.rules) mapped.rules = payloadErrors.rules;
                setFormErrors((prev) => ({ ...prev, ...mapped }));
            }
            setErrMsg(e2.message || "Errore salvataggio coupon");
        } finally {
            setLoading(false);
        }
    }

    async function deleteCoupon(c) {
        const ok = window.confirm(
            `Eliminare questo coupon?\n\n${c.code}${c.name ? " - " + c.name : ""}\n\nAzione irreversibile.`
        );
        if (!ok) return;

        setErrMsg("");
        setLoading(true);
        try {
            await apiFetch(`/api/coupons/admin/${encodeURIComponent(c._id)}`, { method: "DELETE" });
            await loadCoupons();
            if (mode === "edit" && editingId === c._id) resetForm();
        } catch (e) {
            setErrMsg(e.message || "Errore eliminazione coupon");
        } finally {
            setLoading(false);
        }
    }

    function renderCouponsTable(list, emptyLabel) {
        if (!loading && list.length === 0) {
            return <div className="text-muted py-2">{emptyLabel}</div>;
        }

        return (
            <div className="d-flex flex-column gap-3">
                {list.map((c) => {
                    const isReward = !!c.isRewardCoupon;
                    const isUsed = !!c.usedAt;
                    const usageCount = Number(c.usageCount || 0);
                    const maxUses = c?.maxUses == null ? null : Number(c.maxUses);
                    const remainingUses =
                        c?.remainingUses == null ? null : Math.max(0, Number(c.remainingUses || 0));

                    return (
                        <div
                            key={c._id}
                            className="border rounded-4 p-3 p-md-4"
                            style={{ background: "#fff" }}
                        >
                            <div className="d-flex flex-column gap-3">
                                <div className="d-flex flex-column flex-md-row justify-content-between align-items-start gap-2">
                                    <div>
                                        <div className="d-flex flex-wrap align-items-center gap-2">
                                            <code style={{ fontSize: 16, fontWeight: 700 }}>{c.code}</code>

                                            {isReward ? (
                                                <span className="badge text-bg-warning">Reward</span>
                                            ) : (
                                                <span className="badge text-bg-secondary">Manuale</span>
                                            )}

                                            {c.isActive ? (
                                                <span className="badge text-bg-success">Attivo</span>
                                            ) : (
                                                <span className="badge text-bg-danger">Non attivo</span>
                                            )}
                                        </div>

                                        <div className="mt-2 fw-semibold">
                                            {c.name || <span className="text-muted">—</span>}
                                        </div>

                                        <div className="text-muted small mt-1">
                                            {isReward ? "Coupon recensione generato automaticamente" : "Coupon creato manualmente"}
                                        </div>
                                    </div>

                                    <div className="d-flex flex-wrap gap-2">
                                        <button
                                            className="btn btn-sm btn-outline-primary"
                                            onClick={() => startEdit(c)}
                                            disabled={loading}
                                        >
                                            Modifica
                                        </button>

                                        <button
                                            className="btn btn-sm btn-outline-danger"
                                            onClick={() => deleteCoupon(c)}
                                            disabled={loading}
                                        >
                                            Elimina
                                        </button>
                                    </div>
                                </div>

                                <div className="row g-3">
                                    <div className="col-12 col-md-4">
                                        <div className="text-muted small mb-1">Dettagli</div>
                                        {isReward ? (
                                            isUsed ? (
                                                <div>
                                                    <div>✅ Usato</div>
                                                    <div className="text-muted small">{formatDate(c.usedAt)}</div>
                                                </div>
                                            ) : (
                                                <div className="text-muted">Non usato</div>
                                            )
                                        ) : (
                                            <div className="d-flex flex-column gap-1">
                                                <div>
                                                    <strong>{usageCount}</strong> utilizzi
                                                </div>
                                                <div>
                                                    Massimo: <strong>{maxUses == null ? "Illimitato" : maxUses}</strong>
                                                </div>
                                                <div>
                                                    Rimanenti: <strong>{remainingUses == null ? "Illimitati" : remainingUses}</strong>
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    <div className="col-12 col-md-4">
                                        <div className="text-muted small mb-1">Attivo su:</div>

                                        <div className="fw-semibold">
                                            {renderCouponActiveOn(c)}
                                        </div>

                                        <div className="text-muted small mt-3 mb-1">
                                            Sconto applicato:
                                        </div>

                                        <div className="fw-semibold">
                                            {renderCouponDiscount(c)}
                                        </div>

                                        <div className="text-muted small mt-3 mb-1">
                                            Cumulabilità:
                                        </div>

                                        <div className="d-flex flex-column gap-2">
                                            <div className="d-flex flex-wrap align-items-center gap-2">
                                                <span className="small">Primo acquisto -10%:</span>
                                                <span
                                                    className={`badge ${c.combinableWithFirstPurchaseDiscount === false
                                                            ? "text-bg-secondary"
                                                            : "text-bg-success"
                                                        }`}
                                                >
                                                    {c.combinableWithFirstPurchaseDiscount === false ? "No" : "Sì"}
                                                </span>
                                            </div>

                                            <div className="d-flex flex-wrap align-items-center gap-2">
                                                <span className="small">Partita IVA -15%:</span>
                                                <span
                                                    className={`badge ${c.combinableWithPivaDiscount === false
                                                            ? "text-bg-secondary"
                                                            : "text-bg-success"
                                                        }`}
                                                >
                                                    {c.combinableWithPivaDiscount === false ? "No" : "Sì"}
                                                </span>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="col-12 col-md-4">
                                        <div className="text-muted small mb-1">Validità</div>

                                        <div className="d-flex flex-column gap-1">
                                            <div>
                                                <span className="text-muted">Dal:</span>{" "}
                                                <strong>
                                                    {c.startsAt ? formatDate(c.startsAt) : "-"}
                                                </strong>
                                            </div>

                                            <div>
                                                <span className="text-muted">Al:</span>{" "}
                                                <strong>
                                                    {c.endsAt ? formatDate(c.endsAt) : "-"}
                                                </strong>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>
        );
    }

    return (
        <div>
            <div className="d-flex align-items-center justify-content-between mb-3">
                <h3 className="m-0">Coupons</h3>
                <div className="text-muted">
                    Totale: <b>{total}</b>
                </div>
            </div>

            {errMsg ? <div className="alert alert-danger">{errMsg}</div> : null}

            <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
                <input
                    className="form-control"
                    style={{ maxWidth: 320 }}
                    placeholder="Cerca coupon per code o nome..."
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

            <div className="card mb-4">
                <div className="card-body">
                    <div className="d-flex align-items-center justify-content-between mb-3">
                        <h5 className="m-0">
                            {mode === "create" ? "Crea coupon" : `Modifica coupon: ${form.code}`}
                        </h5>
                        {mode === "edit" ? (
                            <button className="btn btn-sm btn-outline-secondary" onClick={resetForm}>
                                Annulla modifica
                            </button>
                        ) : null}
                    </div>

                    {rulesMixedWarning ? (
                        <div className="alert alert-warning py-2">{rulesMixedWarning}</div>
                    ) : null}

                    <form onSubmit={handleCreateOrUpdate} className="row g-3">
                        <div className="col-md-4">
                            <label className="form-label">Code</label>
                            <input
                                className={`form-control ${formErrors.code ? "is-invalid" : ""}`}
                                value={form.code}
                                onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
                                placeholder="ES. PROMO10"
                            />
                            {formErrors.code ? <div className="invalid-feedback">{formErrors.code}</div> : null}
                            <div className="form-text">3-32, solo A-Z 0-9 _ - (sarà salvato uppercase).</div>
                        </div>

                        <div className="col-md-4">
                            <label className="form-label">Nome (opzionale)</label>
                            <input
                                className="form-control"
                                value={form.name}
                                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                                placeholder="Descrizione interna"
                            />
                        </div>

                        <div className="col-md-2">
                            <label className="form-label">Max utilizzi</label>
                            <input
                                className={`form-control ${formErrors.maxUses ? "is-invalid" : ""}`}
                                value={form.maxUses}
                                onChange={(e) => setForm((f) => ({ ...f, maxUses: e.target.value }))}
                                placeholder="Illimitato"
                                inputMode="numeric"
                            />
                            {formErrors.maxUses ? <div className="invalid-feedback">{formErrors.maxUses}</div> : null}
                            <div className="form-text">Lascia vuoto = illimitato</div>
                        </div>

                        <div className="col-md-2 d-flex align-items-end">
                            <div className="form-check">
                                <input
                                    className="form-check-input"
                                    type="checkbox"
                                    checked={!!form.isActive}
                                    onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
                                    id="isActiveCoupon"
                                />
                                <label className="form-check-label" htmlFor="isActiveCoupon">
                                    Attivo
                                </label>
                            </div>
                        </div>

                        <div className="col-md-6">
                            <label className="form-label">Inizio (opzionale)</label>
                            <input
                                type="datetime-local"
                                className={`form-control ${formErrors.startsAt ? "is-invalid" : ""}`}
                                value={form.startsAt}
                                onChange={(e) => setForm((f) => ({ ...f, startsAt: e.target.value }))}
                            />
                            {formErrors.startsAt ? <div className="invalid-feedback">{formErrors.startsAt}</div> : null}
                        </div>

                        <div className="col-md-6">
                            <label className="form-label">Fine (opzionale)</label>
                            <input
                                type="datetime-local"
                                className={`form-control ${formErrors.endsAt ? "is-invalid" : ""}`}
                                value={form.endsAt}
                                onChange={(e) => setForm((f) => ({ ...f, endsAt: e.target.value }))}
                            />
                            {formErrors.endsAt ? <div className="invalid-feedback">{formErrors.endsAt}</div> : null}
                        </div>

                        <div className="col-12">
                            <hr className="my-2" />
                            <h6 className="m-0">Valore coupon</h6>
                        </div>

                        <div className="col-md-6">
                            <label className="form-label">Tipo</label>
                            <select
                                className={`form-select ${formErrors.discountType ? "is-invalid" : ""}`}
                                value={form.discountType}
                                onChange={(e) => setForm((f) => ({ ...f, discountType: e.target.value }))}
                                disabled={loading}
                            >
                                <option value="percent">Percentuale (%)</option>
                                <option value="fixed">Importo fisso (EUR per unità)</option>
                            </select>
                            {formErrors.discountType ? <div className="invalid-feedback">{formErrors.discountType}</div> : null}
                        </div>

                        <div className="col-md-6">
                            <label className="form-label">Valore</label>
                            <input
                                className={`form-control ${formErrors.discountValue ? "is-invalid" : ""}`}
                                value={form.discountValue}
                                onChange={(e) => setForm((f) => ({ ...f, discountValue: e.target.value }))}
                                placeholder={form.discountType === "fixed" ? "es. 5,00" : "es. 10"}
                                disabled={loading}
                            />
                            {formErrors.discountValue ? <div className="invalid-feedback">{formErrors.discountValue}</div> : null}
                            <div className="form-text">
                                {form.discountType === "fixed" ? "EUR per unità (verrà convertito in cents)." : "1..100"}
                            </div>
                        </div>

                        <div className="col-12">
                            <hr className="my-2" />

                            <h6 className="mb-3">Cumulabilità con gli sconti automatici</h6>

                            <div className="form-check mb-2">
                                <input
                                    className="form-check-input"
                                    type="checkbox"
                                    id="combinableWithFirstPurchaseDiscount"
                                    checked={!!form.combinableWithFirstPurchaseDiscount}
                                    onChange={(e) =>
                                        setForm((f) => ({
                                            ...f,
                                            combinableWithFirstPurchaseDiscount: e.target.checked,
                                        }))
                                    }
                                    disabled={loading}
                                />
                                <label
                                    className="form-check-label"
                                    htmlFor="combinableWithFirstPurchaseDiscount"
                                >
                                    Cumulabile con sconto primo acquisto -10%
                                </label>
                            </div>

                            <div className="form-check">
                                <input
                                    className="form-check-input"
                                    type="checkbox"
                                    id="combinableWithPivaDiscount"
                                    checked={!!form.combinableWithPivaDiscount}
                                    onChange={(e) =>
                                        setForm((f) => ({
                                            ...f,
                                            combinableWithPivaDiscount: e.target.checked,
                                        }))
                                    }
                                    disabled={loading}
                                />
                                <label
                                    className="form-check-label"
                                    htmlFor="combinableWithPivaDiscount"
                                >
                                    Cumulabile con sconto Partita IVA -15%
                                </label>
                            </div>

                            <div className="form-text mt-2">
                                Deseleziona uno sconto per impedirne la cumulabilità
                                con questo coupon.
                            </div>
                        </div>

                        <div className="col-12">
                            <hr className="my-2" />
                            <div className="d-flex align-items-center justify-content-between">
                                <h6 className="m-0">Associa prodotti</h6>
                                <div className="text-muted" style={{ fontSize: 13 }}>
                                    Selezionati: <b>{selectedCount}</b>
                                </div>
                            </div>

                            {typeof formErrors.rules === "string" ? (
                                <div className="alert alert-danger mt-2 mb-0">{formErrors.rules}</div>
                            ) : null}

                            {productsErr ? <div className="alert alert-danger mt-2 mb-0">{productsErr}</div> : null}
                            {productsLoading ? <div className="text-muted mt-2">Caricamento prodotti...</div> : null}

                            {!productsLoading && !productsErr ? (
                                <div className="table-responsive mt-2">
                                    <table className="table table-sm align-middle">
                                        <thead>
                                            <tr>
                                                <th style={{ width: 36 }} />
                                                <th>productId</th>
                                                <th>Nome</th>
                                                <th style={{ width: 110 }}>Attivo</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {(products || []).map((p) => {
                                                const pid = String(p._id || "").trim();
                                                const publicProductId = String(p.productId || "").trim();

                                                if (!pid) return null;

                                                const checked = selectedSet.has(pid);

                                                return (
                                                    <tr key={p._id || pid}>
                                                        <td>
                                                            <input
                                                                className="form-check-input"
                                                                type="checkbox"
                                                                checked={checked}
                                                                onChange={(e) => toggleProduct(pid, e.target.checked)}
                                                                disabled={loading}
                                                            />
                                                        </td>
                                                        <td><code>{publicProductId || "—"}</code></td>
                                                        <td>{p.name || "—"}</td>
                                                        <td>{p.isActive ? "✅" : "⛔️"}</td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            ) : null}
                        </div>

                        <div className="col-12 d-flex gap-2 mt-2">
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

            <div className="card mb-4">
                <div className="card-body">
                    <div className="d-flex align-items-center justify-content-between mb-3">
                        <h5 className="m-0">Coupon manuali</h5>
                        <div className="text-muted" style={{ fontSize: 13 }}>
                            {manualCoupons.length} in questa pagina
                        </div>
                    </div>

                    {renderCouponsTable(manualCoupons, "Nessun coupon manuale trovato in questa pagina.")}
                </div>
            </div>

            <div className="card">
                <div className="card-body">
                    <div className="d-flex align-items-center justify-content-between mb-3">
                        <h5 className="m-0">Coupon automatici</h5>
                        <div className="text-muted" style={{ fontSize: 13 }}>
                            {rewardCoupons.length} in questa pagina
                        </div>
                    </div>

                    {renderCouponsTable(rewardCoupons, "Nessun coupon automatico trovato in questa pagina.")}
                </div>
            </div>

            {loading ? <div className="text-muted mt-3">Caricamento...</div> : null}
        </div>
    );
}
