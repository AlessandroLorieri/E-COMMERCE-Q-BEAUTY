import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../shop/context/AuthContext";

function formatDate(iso) {
    try {
        return new Date(iso).toLocaleString("it-IT", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        });
    } catch {
        return iso || "-";
    }
}

function customerTypeMeta(customerTypeRaw) {
    const customerType = String(customerTypeRaw || "").trim().toLowerCase();

    if (customerType === "piva") {
        return {
            label: "Partita IVA",
            badgeClass: "badge text-bg-warning",
        };
    }

    return {
        label: "Privato",
        badgeClass: "badge text-bg-secondary",
    };
}

export default function AdminUsers() {
    const navigate = useNavigate();
    const { authFetch } = useAuth();

    const [loading, setLoading] = useState(false);
    const [errMsg, setErrMsg] = useState("");

    const [users, setUsers] = useState([]);
    const [page, setPage] = useState(1);
    const [limit] = useState(20);
    const [pages, setPages] = useState(1);
    const [total, setTotal] = useState(0);

    const [q, setQ] = useState("");
    const [customerTypeFilter, setCustomerTypeFilter] = useState("");
    const [purchaseFilter, setPurchaseFilter] = useState("");
    const [openId, setOpenId] = useState(null);
    const [copiedEmailId, setCopiedEmailId] = useState(null);

    const qs = useMemo(() => {
        const sp = new URLSearchParams();
        sp.set("page", String(page));
        sp.set("limit", String(limit));
        if (q.trim()) sp.set("q", q.trim());
        if (customerTypeFilter) sp.set("customerType", customerTypeFilter);
        if (purchaseFilter) sp.set("purchaseFilter", purchaseFilter);
        return sp.toString();
    }, [page, limit, q, customerTypeFilter, purchaseFilter]);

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
                const next = encodeURIComponent("/admin/users");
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

    async function loadUsers() {
        setErrMsg("");
        setLoading(true);

        try {
            const data = await apiFetch(`/api/auth/admin/users?${qs}`, { method: "GET" });
            const list = Array.isArray(data.users) ? data.users.filter((u) => u && u._id) : [];

            setUsers(list);
            setPage(data.page || 1);
            setPages(data.pages || 1);
            setTotal(data.total || 0);
        } catch (e) {
            setErrMsg(e.message || "Errore caricamento utenti");
        } finally {
            setLoading(false);
        }
    }

    useEffect(() => {
        loadUsers();
    }, [qs]);

    return (
        <div className="admin-users">
            <div className="d-flex align-items-center justify-content-between mb-3">
                <h3 className="m-0">Utenti</h3>
                <div className="text-muted">
                    Totale: <b>{total}</b>
                </div>
            </div>

            {errMsg ? <div className="alert alert-danger">{errMsg}</div> : null}

            <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
                <input
                    className="form-control"
                    style={{ maxWidth: 360 }}
                    placeholder="Cerca email, nome, ragione sociale, P.IVA, SDI, PEC..."
                    value={q}
                    onChange={(e) => {
                        setPage(1);
                        setQ(e.target.value);
                    }}
                />

                <select
                    className="form-select"
                    style={{ maxWidth: 180 }}
                    value={customerTypeFilter}
                    onChange={(e) => {
                        setPage(1);
                        setCustomerTypeFilter(e.target.value);
                    }}
                >
                    <option value="">Tutti</option>
                    <option value="private">Privato</option>
                    <option value="piva">Partita IVA</option>
                </select>

                <select
                    className="form-select"
                    style={{ maxWidth: 240 }}
                    value={purchaseFilter}
                    onChange={(e) => {
                        setPage(1);
                        setPurchaseFilter(e.target.value);
                    }}
                >
                    <option value="">Tutti gli acquisti</option>
                    <option value="never">Mai acquistato</option>
                    <option value="30">Inattivi da almeno 30 giorni</option>
                    <option value="60">Inattivi da almeno 60 giorni</option>
                    <option value="90">Inattivi da almeno 90 giorni</option>
                    <option value="180">Inattivi da almeno 180 giorni</option>
                    <option value="365">Inattivi da almeno 365 giorni</option>
                </select>

                <div className="ms-auto d-flex gap-2 align-items-center">
                    <button
                        className="btn btn-outline-secondary"
                        disabled={loading || page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                        Prev
                    </button>

                    <div className="text-muted">
                        Pagina <b>{page}</b> / {pages}
                    </div>

                    <button
                        className="btn btn-outline-secondary"
                        disabled={loading || page >= pages}
                        onClick={() => setPage((p) => Math.min(pages, p + 1))}
                    >
                        Next
                    </button>
                </div>
            </div>

            <div className="list-group">
                {(users || []).map((u) => {
                    const isOpen = openId === u._id;

                    const fullName = [u?.firstName, u?.lastName].filter(Boolean).join(" ").trim() || "-";
                    const customerType = customerTypeMeta(u?.customerType);

                    const companyName = u?.companyName || "-";
                    const vatNumber = u?.vatNumber || "-";
                    const taxCode = u?.taxCode || "-";
                    const sdiCode = u?.sdiCode || "-";
                    const pec = u?.pec || "-";
                    const phone = u?.phone || "-";
                    const orders = Array.isArray(u?.orders) ? u.orders.filter(Boolean) : [];

                    const billingAddress = u?.billingAddress || null;
                    const billingCivic = billingAddress?.streetNumber ? `, ${billingAddress.streetNumber}` : "";
                    const hasBillingAddress =
                        !!String(billingAddress?.address || "").trim() &&
                        !!String(billingAddress?.city || "").trim() &&
                        !!String(billingAddress?.cap || "").trim();

                    const billingAddressText = hasBillingAddress
                        ? `${billingAddress.address}${billingCivic}, ${billingAddress.city} (${billingAddress.cap})`
                        : (u?.customerType === "piva" ? "Sede legale non impostata" : "-");

                    return (
                        <div
                            key={u._id}
                            className={`list-group-item ${isOpen ? "border border-primary" : ""}`}
                        >
                            <div className="d-flex justify-content-between align-items-start gap-3 flex-wrap">

                                {/* Colonna sinistra: nome, tipologia ed email */}
                                <div style={{ minWidth: 0, flex: "1 1 230px" }}>

                                    <button
                                        type="button"
                                        className="btn p-0 border-0 bg-transparent text-start"
                                        onClick={() => setOpenId((prev) => (prev === u._id ? null : u._id))}
                                        aria-expanded={isOpen}
                                    >
                                        <div className="fw-semibold">
                                            {fullName}
                                        </div>

                                        <div
                                            className="d-flex flex-wrap gap-2 align-items-center"
                                            style={{ fontSize: 13 }}
                                        >
                                            <span className={customerType.badgeClass}>
                                                {customerType.label}
                                            </span>

                                            {u?.customerType === "piva" && !hasBillingAddress ? (
                                                <span className="badge text-bg-danger">
                                                    Sede legale mancante
                                                </span>
                                            ) : null}
                                        </div>
                                    </button>

                                    {/* Email e icona copia */}
                                    <div
                                        className="d-flex flex-wrap gap-2 align-items-center mt-2"
                                        style={{ fontSize: 13 }}
                                    >
                                        <span
                                            className="text-muted"
                                            style={{ overflowWrap: "anywhere" }}
                                        >
                                            {u?.email || "-"}
                                        </span>

                                        <button
                                            type="button"
                                            className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center justify-content-center p-1"
                                            style={{ width: 28, height: 28 }}
                                            disabled={!u?.email}
                                            aria-label={copiedEmailId === u._id ? "Email copiata" : "Copia email"}
                                            title={copiedEmailId === u._id ? "Email copiata" : "Copia email"}
                                            onClick={async () => {
                                                try {
                                                    await navigator.clipboard.writeText(String(u.email));
                                                    setCopiedEmailId(u._id);

                                                    setTimeout(() => {
                                                        setCopiedEmailId((current) =>
                                                            current === u._id ? null : current
                                                        );
                                                    }, 1800);
                                                } catch (err) {
                                                    console.error("Errore copia email:", err);
                                                }
                                            }}
                                        >
                                            {copiedEmailId === u._id ? (
                                                <svg
                                                    width="16"
                                                    height="16"
                                                    viewBox="0 0 24 24"
                                                    fill="none"
                                                    stroke="#198754"
                                                    strokeWidth="2"
                                                    strokeLinecap="round"
                                                    strokeLinejoin="round"
                                                    aria-hidden="true"
                                                >
                                                    <path d="M20 6 9 17l-5-5" />
                                                </svg>
                                            ) : (
                                                <svg
                                                    width="16"
                                                    height="16"
                                                    viewBox="0 0 24 24"
                                                    fill="none"
                                                    stroke="currentColor"
                                                    strokeWidth="2"
                                                    strokeLinecap="round"
                                                    strokeLinejoin="round"
                                                    aria-hidden="true"
                                                >
                                                    <rect x="8" y="8" width="13" height="13" rx="2" />
                                                    <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
                                                </svg>
                                            )}
                                        </button>
                                    </div>
                                </div>

                                {/* Colonna destra: registrazione e acquisti */}
                                <button
                                    type="button"
                                    className="btn p-0 border-0 bg-transparent text-end"
                                    onClick={() => setOpenId((prev) => (prev === u._id ? null : u._id))}
                                    aria-expanded={isOpen}
                                    style={{ flex: "0 0 auto" }}
                                >
                                    <div style={{ fontSize: 13 }}>
                                        <span className="text-muted">Registrato il: </span>
                                        <span className="fw-semibold">
                                            {formatDate(u?.createdAt)}
                                        </span>
                                    </div>

                                    <div style={{ fontSize: 13 }}>
                                        <span className="text-muted">Ultimo acquisto: </span>
                                        <span className="fw-semibold">
                                            {u?.lastPurchaseAt
                                                ? formatDate(u.lastPurchaseAt)
                                                : "Mai acquistato"}
                                        </span>
                                    </div>

                                    <div className="text-muted" style={{ fontSize: 12 }}>
                                        {u?.lastPurchaseAt ? (
                                            <>
                                                {Math.max(
                                                    0,
                                                    Math.floor(
                                                        (Date.now() - new Date(u.lastPurchaseAt).getTime()) /
                                                        86400000
                                                    )
                                                )} giorni fa ·{" "}
                                            </>
                                        ) : null}
                                        {u?.paidOrderCount || 0} acquisti validi
                                    </div>
                                </button>
                            </div>

                            {isOpen ? (
                                <div className="mt-3 pt-3 border-top">
                                    <div className="row g-3">
                                        <div className="col-12 col-lg-6">
                                            <div className="fw-semibold mb-2">Dati utente</div>
                                            <div style={{ fontSize: 14 }}>
                                                <div><span className="text-muted">Nome:</span> <b>{u?.firstName || "-"}</b></div>
                                                <div><span className="text-muted">Cognome:</span> <b>{u?.lastName || "-"}</b></div>
                                                <div><span className="text-muted">Email:</span> <b>{u?.email || "-"}</b></div>
                                                <div><span className="text-muted">Telefono:</span> <b>{phone}</b></div>
                                                <div>
                                                    <span className="text-muted">Tipo cliente:</span>{" "}
                                                    <span className={customerType.badgeClass}>{customerType.label}</span>
                                                </div>
                                                <div><span className="text-muted">Ruolo:</span> <b>{u?.role || "user"}</b></div>
                                                <div><span className="text-muted">Registrato il:</span> <b>{formatDate(u?.createdAt)}</b></div>
                                            </div>
                                        </div>

                                        <div className="col-12 col-lg-6">
                                            <div className="fw-semibold mb-2">Fatturazione</div>

                                            {u?.customerType === "piva" && !hasBillingAddress ? (
                                                <div className="alert alert-warning py-2 mb-3" role="alert" style={{ fontSize: 14 }}>
                                                    Sede legale di fatturazione non impostata.
                                                </div>
                                            ) : null}

                                            <div style={{ fontSize: 14 }}>
                                                {u?.customerType === "piva" ? (
                                                    <>
                                                        <div><span className="text-muted">Ragione sociale:</span> <b>{companyName}</b></div>
                                                        <div><span className="text-muted">Partita IVA:</span> <b>{vatNumber}</b></div>
                                                        <div><span className="text-muted">Codice fiscale:</span> <b>{taxCode}</b></div>
                                                        <div><span className="text-muted">Codice SDI:</span> <b>{sdiCode}</b></div>
                                                        <div><span className="text-muted">PEC:</span> <b>{pec}</b></div>
                                                        <div className="mt-2">
                                                            <span className="text-muted">Sede legale:</span> <b>{billingAddressText}</b>
                                                        </div>
                                                    </>
                                                ) : (
                                                    <>
                                                        <div><span className="text-muted">Intestatario:</span> <b>{fullName}</b></div>
                                                        <div><span className="text-muted">Codice fiscale:</span> <b>{taxCode}</b></div>
                                                        <div className="mt-2">
                                                            <span className="text-muted">Indirizzo fatturazione:</span> <b>{billingAddressText}</b>
                                                        </div>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="mt-3">
                                        <div className="fw-semibold mb-2">Ordini</div>

                                        <div className="list-group">
                                            <div className="list-group-item" style={{ fontSize: 14 }}>
                                                {orders.length ? (
                                                    <div className="d-flex flex-wrap gap-2">
                                                        {orders.map((orderId) => (
                                                            <span key={orderId} className="badge text-bg-light border">
                                                                {orderId}
                                                            </span>
                                                        ))}
                                                    </div>
                                                ) : (
                                                    <span className="text-muted">Nessun ordine</span>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="mt-3 text-muted" style={{ fontSize: 13 }}>
                                        ID utente: {u._id}
                                    </div>
                                </div>
                            ) : null}
                        </div>
                    );
                })}

                {!loading && users.length === 0 ? (
                    <div className="list-group-item text-muted py-4">Nessun utente trovato.</div>
                ) : null}
            </div>

            {loading ? <div className="text-muted mt-3">Caricamento...</div> : null}
        </div>
    );
}