import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { toCents } from "../utils/money";
import { useAuth } from "./AuthContext";

const ShopContext = createContext(null);

const CART_KEY = "qbeauty_shop_cart_v3";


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

const SET_PRODUCT_KEY = normalizeProductKey(SET_PRODUCT_ID);
const KIT_PRODUCT_KEY = normalizeProductKey(KIT_PRODUCT_ID);


function getCouponStorageKey(cartKey) {
    return `${cartKey}:coupon`;
}

function getPartnerCouponStorageKey(cartKey) {
    return `${cartKey}:partner-coupon`;
}

function getOrderNoteStorageKey(cartKey) {
    return `${cartKey}:order-note`;
}

function hydrateCouponFromStorage(key, storage) {
    try {
        const raw = storage.getItem(key);
        if (!raw) return "";
        try {
            const parsed = JSON.parse(raw);
            return typeof parsed === "string" ? parsed : String(raw);
        } catch {
            return String(raw);
        }
    } catch {
        return "";
    }
}

function hydrateOrderNoteFromStorage(key, storage) {
    try {
        const raw = storage.getItem(key);
        if (!raw) return "";
        try {
            const parsed = JSON.parse(raw);
            return typeof parsed === "string" ? parsed : String(raw);
        } catch {
            return String(raw);
        }
    } catch {
        return "";
    }
}

function normalizeId(x) {
    return x == null ? "" : String(x);
}

function getCartStorageKey(user) {
    const id = user?.id || user?._id || user?.email;
    return `${CART_KEY}:${id || "guest"}`;
}

function getCartStorage(user, loading) {
    if (loading || !user) return sessionStorage;
    return localStorage;
}

function hydrateCartFromStorage(key, storage) {
    try {
        const raw = storage.getItem(key);
        if (!raw) return [];
        const saved = JSON.parse(raw);
        if (!Array.isArray(saved)) return [];
        return saved
            .map((item) => {
                const id = normalizeId(item?.id);
                const qty = Math.max(1, Number(item?.qty) || 1);
                if (!id) return null;
                return { id, qty };
            })
            .filter(Boolean);
    } catch {
        return [];
    }
}

function pickProductId(p) {
    return normalizeId(p?._id || p?.id);
}

function extractProductsList(data) {
    if (Array.isArray(data)) return data;
    return data?.products || data?.items || data?.data || [];
}

function isProductActive(p) {
    if (typeof p?.isActive === "boolean") return p.isActive;
    if (typeof p?.active === "boolean") return p.active;
    if (typeof p?.enabled === "boolean") return p.enabled;
    if (typeof p?.disabled === "boolean") return !p.disabled;

    if (typeof p?.status === "string") {
        const s = p.status.toLowerCase();
        if (["inactive", "disabled", "draft", "archived", "deleted"].includes(s)) return false;
        if (["active", "published", "public"].includes(s)) return true;
    }

    return true;
}
function normalizeProductFromApi(p, isPiva = false) {
    const mongoId = p?._id ? String(p._id) : "";
    const legacyId = p?.id != null ? String(p.id) : "";
    const id = mongoId || legacyId;
    if (!id) return null;

    const originalPriceCents =
        Number(p?.priceCents ?? p?.unitPriceCents ?? p?.amountCents ?? p?.price_in_cents) ||
        (p?.price != null && p?.price !== "" ? toCents(p.price) : 0);


    const productKey = normalizeProductKey(p?.productId || p?.id);

    const isBundle =
        productKey === SET_PRODUCT_KEY ||
        productKey === KIT_PRODUCT_KEY;

    const salePriceCents = p?.salePriceCents == null
        ? NaN
        : Number(p.salePriceCents);


    const pivaPriceRaw = p?.pivaPriceCents;

    const pivaPriceCents =
        pivaPriceRaw == null || pivaPriceRaw === ""
            ? NaN
            : Number(pivaPriceRaw);

    const basePriceCents =
        isBundle &&
            isPiva &&
            Number.isInteger(pivaPriceCents) &&
            pivaPriceCents >= 0
            ? pivaPriceCents
            : originalPriceCents;

    const saleApplied =
        Boolean(p?.saleEnabled) &&
        Number.isInteger(salePriceCents) &&
        salePriceCents >= 0 &&
        (
            isBundle
                ? salePriceCents <= basePriceCents
                : salePriceCents < basePriceCents
        );

    const priceCents = saleApplied
        ? Math.trunc(salePriceCents)
        : Math.trunc(basePriceCents);


    const price = priceCents / 100;

    const image =
        p?.image ||
        p?.imageUrl ||
        p?.cover ||
        p?.coverUrl ||
        p?.thumbnail ||
        (Array.isArray(p?.images) && p.images[0]) ||
        (Array.isArray(p?.gallery) && p.gallery[0]) ||
        "";

    return {
        ...p,
        id,
        _id: mongoId || p?._id,
        legacyId,

        originalPriceCents: Math.trunc(originalPriceCents),
        priceCents,
        price,

        saleApplied,
        image,
        __active: isProductActive(p),
    };
}

function mergeCartLines(lines) {
    const m = new Map();
    for (const x of lines) {
        const id = normalizeId(x?.id);
        const qty = Math.max(1, Number(x?.qty) || 1);
        if (!id) continue;
        m.set(id, (m.get(id) || 0) + qty);
    }
    return Array.from(m.entries()).map(([id, qty]) => ({ id, qty }));
}

function getProductStockQty(product) {
    const raw = product?.stockQty;

    if (raw === null || raw === undefined || raw === "") return null;

    const n = Number(raw);
    if (!Number.isFinite(n)) return null;

    return Math.max(0, Math.floor(n));
}

export function ShopProvider({ children }) {
    const { user, token, loading, logout: authLogout, authFetch } = useAuth();
    const apiBase = String(import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");

    const cartKey = useMemo(() => getCartStorageKey(loading ? null : user), [
        loading,
        user?.id,
        user?._id,
        user?.email,
    ]);

    const cartStorage = useMemo(() => getCartStorage(loading ? null : user, loading), [
        loading,
        user?.id,
        user?._id,
        user?.email,
    ]);

    const couponKey = useMemo(() => getCouponStorageKey(cartKey), [cartKey]);
    const partnerCouponKey = useMemo(() => getPartnerCouponStorageKey(cartKey), [cartKey]);
    const orderNoteKey = useMemo(() => getOrderNoteStorageKey(cartKey), [cartKey]);

    const [couponCode, setCouponCode] = useState(() =>
        hydrateCouponFromStorage(getCouponStorageKey(getCartStorageKey(null)), sessionStorage)
    );

    const [partnerCouponCode, setPartnerCouponCode] = useState(() =>
        hydrateCouponFromStorage(getPartnerCouponStorageKey(getCartStorageKey(null)), sessionStorage)
    );

    const [orderNote, setOrderNote] = useState(() =>
        hydrateOrderNoteFromStorage(getOrderNoteStorageKey(getCartStorageKey(null)), sessionStorage)
    );

    const skipPersistCouponRef = useRef(false);
    const prevCouponKeyRef = useRef(couponKey);

    const skipPersistPartnerCouponRef = useRef(false);
    const prevPartnerCouponKeyRef = useRef(partnerCouponKey);

    const skipPersistOrderNoteRef = useRef(false);
    const prevOrderNoteKeyRef = useRef(orderNoteKey);

    useEffect(() => {
        const next = hydrateCouponFromStorage(couponKey, cartStorage);

        setCouponCode((prev) => {
            const prevKey = prevCouponKeyRef.current;

            const prevWasGuest = String(prevKey).includes(":guest");
            const nextIsUser = !String(couponKey).includes(":guest");

            if (prevWasGuest && nextIsUser && !next && prev) {
                try {
                    cartStorage.setItem(couponKey, prev);
                } catch { }
                return prev;
            }

            return next || "";
        });

        prevCouponKeyRef.current = couponKey;
        skipPersistCouponRef.current = true;
    }, [couponKey, cartStorage]);

    useEffect(() => {
        const next = hydrateCouponFromStorage(partnerCouponKey, cartStorage);

        setPartnerCouponCode((prev) => {
            const prevKey = prevPartnerCouponKeyRef.current;

            const prevWasGuest = String(prevKey).includes(":guest");
            const nextIsUser = !String(partnerCouponKey).includes(":guest");

            if (prevWasGuest && nextIsUser && !next && prev) {
                try {
                    cartStorage.setItem(partnerCouponKey, prev);
                } catch { }
                return prev;
            }

            return next || "";
        });

        prevPartnerCouponKeyRef.current = partnerCouponKey;
        skipPersistPartnerCouponRef.current = true;
    }, [partnerCouponKey, cartStorage]);

    useEffect(() => {
        const next = hydrateOrderNoteFromStorage(orderNoteKey, cartStorage);

        setOrderNote((prev) => {
            const prevKey = prevOrderNoteKeyRef.current;

            const prevWasGuest = String(prevKey).includes(":guest");
            const nextIsUser = !String(orderNoteKey).includes(":guest");

            if (prevWasGuest && nextIsUser && !next && prev) {
                try {
                    cartStorage.setItem(orderNoteKey, prev);
                } catch { }
                return prev;
            }

            return next || "";
        });

        prevOrderNoteKeyRef.current = orderNoteKey;
        skipPersistOrderNoteRef.current = true;
    }, [orderNoteKey, cartStorage]);

    useEffect(() => {
        if (skipPersistCouponRef.current) {
            skipPersistCouponRef.current = false;
            return;
        }

        try {
            const v = String(couponCode || "").trim();
            if (!v) cartStorage.removeItem(couponKey);
            else cartStorage.setItem(couponKey, v);
        } catch { }
    }, [couponCode, couponKey, cartStorage]);

    useEffect(() => {
        if (skipPersistPartnerCouponRef.current) {
            skipPersistPartnerCouponRef.current = false;
            return;
        }

        try {
            const v = String(partnerCouponCode || "").trim();
            if (!v) cartStorage.removeItem(partnerCouponKey);
            else cartStorage.setItem(partnerCouponKey, v);
        } catch { }
    }, [partnerCouponCode, partnerCouponKey, cartStorage]);

    useEffect(() => {
        if (skipPersistOrderNoteRef.current) {
            skipPersistOrderNoteRef.current = false;
            return;
        }

        try {
            const v = String(orderNote || "");
            if (!v.trim()) cartStorage.removeItem(orderNoteKey);
            else cartStorage.setItem(orderNoteKey, v);
        } catch { }
    }, [orderNote, orderNoteKey, cartStorage]);

    // PRODUCTS
    const [products, setProducts] = useState([]);
    const [productsLoading, setProductsLoading] = useState(false);
    const [productsError, setProductsError] = useState("");

    useEffect(() => {
        let alive = true;

        async function fetchProducts() {
            if (!apiBase) return;

            setProductsLoading(true);
            setProductsError("");

            const candidates = [
                `${apiBase}/api/products`,
                `${apiBase}/api/products/public`,
                `${apiBase}/api/products/shop`,
            ];

            let lastErr = null;

            try {
                for (const url of candidates) {
                    try {
                        const res = await fetch(url, { credentials: "include" });
                        const data = await res.json().catch(() => ({}));
                        if (!res.ok) throw new Error(data?.message || `Errore prodotti (${res.status})`);

                        const list = extractProductsList(data);

                        const normalized = (list || [])
                            .map((p) => normalizeProductFromApi(p, user?.customerType === "piva"))
                            .filter(Boolean);


                        if (!alive) return;
                        setProducts(normalized);
                        return;
                    } catch (e) {
                        lastErr = e;
                    }
                }

                if (!alive) return;
                setProducts([]);
                setProductsError(lastErr?.message || "Errore caricamento prodotti");
            } finally {
                if (!alive) return;
                setProductsLoading(false);
            }
        }

        fetchProducts();
        return () => {
            alive = false;
        };
    }, [apiBase, user?.customerType]);

    const productsById = useMemo(() => {
        const m = new Map();
        for (const p of products) {
            const a = normalizeId(p?.id);
            const b = normalizeId(p?._id);
            const c = normalizeId(p?.legacyId);
            if (a) m.set(a, p);
            if (b) m.set(b, p);
            if (c) m.set(c, p);
        }
        return m;
    }, [products]);

    function findProductByProductId(productId) {
        const wanted = normalizeProductKey(productId);
        return (
            products.find((p) => normalizeProductKey(p?.productId || p?.id) === wanted) || null
        );
    }

    function buildCartStockMovements(lines = []) {
        const map = new Map();

        function add(productId, qty) {
            const key = normalizeProductKey(productId);
            const amount = Math.max(0, Math.trunc(Number(qty) || 0));
            if (!key || amount <= 0) return;
            map.set(key, (map.get(key) || 0) + amount);
        }

        for (const line of lines) {
            const id = normalizeId(line?.id);
            const qty = Math.max(0, Math.trunc(Number(line?.qty) || 0));
            if (!id || qty <= 0) continue;

            const product = productsById.get(id);
            const productKey = normalizeProductKey(product?.productId || product?.id);
            if (!productKey) continue;


            if (
                productKey === SET_PRODUCT_KEY ||
                productKey === KIT_PRODUCT_KEY
            ) {
                const componentIds =
                    productKey === SET_PRODUCT_KEY
                        ? SET_COMPONENT_IDS
                        : KIT_COMPONENT_IDS;

                for (const componentId of componentIds) {
                    add(componentId, qty);
                }

                continue;
            }


            add(product?.productId || product?.id, qty);
        }

        return Array.from(map.entries()).map(([productId, qty]) => ({ productId, qty }));
    }

    function replaceLineQty(lines, targetId, nextQty) {
        const id = normalizeId(targetId);
        const qty = Math.max(0, Math.trunc(Number(nextQty) || 0));
        const exists = lines.some((x) => normalizeId(x.id) === id);

        if (exists) {
            return qty > 0
                ? lines.map((x) => (normalizeId(x.id) === id ? { ...x, qty } : x))
                : lines.filter((x) => normalizeId(x.id) !== id);
        }

        return qty > 0 ? [...lines, { id, qty }] : lines;
    }

    function resolveToMongoId(anyId) {
        const id = normalizeId(anyId);
        if (!id) return "";
        const p = productsById.get(id);
        return normalizeId(p?._id || p?.id || id);
    }


    function getClampedCartQty(productId, requestedQty, baseLines = cartRaw) {
        const id = normalizeId(productId);
        const desiredQty = Math.max(0, Math.trunc(Number(requestedQty) || 0));

        const targetProduct = productsById.get(id);
        const targetKey = normalizeProductKey(
            targetProduct?.productId || targetProduct?.id
        );

        const isBundleTarget =
            targetKey === SET_PRODUCT_KEY ||
            targetKey === KIT_PRODUCT_KEY;

        if (isBundleTarget && user?.customerType === "piva") {
            const raw = targetProduct?.pivaPriceCents;
            const pivaPrice = raw == null || raw === ""
                ? NaN
                : Number(raw);

            if (!Number.isInteger(pivaPrice) || pivaPrice < 0) {
                return 0;
            }
        }

        for (let qty = desiredQty; qty >= 0; qty--) {

            const candidateLines = replaceLineQty(baseLines, id, qty);
            const movements = buildCartStockMovements(candidateLines);


            const overflow = movements.find(({ productId: movementId, qty: movementQty }) => {
                const product = findProductByProductId(movementId);

                if (!product || product.__active !== true) {
                    return true;
                }

                const stockQty = getProductStockQty(product);

                return stockQty === null || movementQty > stockQty;
            });


            if (!overflow) return qty;
        }

        return 0;
    }

    function isCartLineValid(line) {
        const id = normalizeId(line?.id);
        const p = productsById.get(id);
        return !!p && p.__active === true;
    }

    // CART
    const [cartRaw, setCartRaw] = useState(() => hydrateCartFromStorage(getCartStorageKey(null), sessionStorage));

    const skipPersistRef = useRef(false);
    const prevCartKeyRef = useRef(cartKey);

    useEffect(() => {
        const next = hydrateCartFromStorage(cartKey, cartStorage);

        setCartRaw((prev) => {
            const prevKey = prevCartKeyRef.current;

            const prevWasGuest = String(prevKey).endsWith(":guest");
            const nextIsUser = !String(cartKey).endsWith(":guest");

            if (prevWasGuest && nextIsUser && next.length === 0 && prev.length > 0) {
                try {
                    cartStorage.setItem(cartKey, JSON.stringify(prev));
                } catch { }
                return prev;
            }

            return next;
        });

        prevCartKeyRef.current = cartKey;
        skipPersistRef.current = true;
    }, [cartKey, cartStorage]);

    useEffect(() => {
        if (skipPersistRef.current) {
            skipPersistRef.current = false;
            return;
        }
        try {
            cartStorage.setItem(cartKey, JSON.stringify(cartRaw));
        } catch { }
    }, [cartRaw, cartKey, cartStorage]);

    useEffect(() => {
        if (productsLoading) return;
        if (!products.length) return;
        if (!cartRaw.length) return;

        setCartRaw((prev) => {
            const migrated = prev.map((x) => ({ ...x, id: resolveToMongoId(x.id) }));
            const merged = mergeCartLines(migrated);

            const reconciled = [];

            for (const line of merged) {
                const id = normalizeId(line.id);
                const p = productsById.get(id);

                if (!p || p.__active !== true) continue;

                const allowedQty = getClampedCartQty(id, line.qty, reconciled);

                if (allowedQty <= 0) continue;

                reconciled.push({
                    ...line,
                    qty: allowedQty,
                });
            }

            const same =
                reconciled.length === prev.length &&
                reconciled.every((x, i) => x.id === prev[i].id && x.qty === prev[i].qty);

            return same ? prev : reconciled;
        });
    }, [productsLoading, productsById, cartRaw.length]);

    const cart = useMemo(() => {
        return cartRaw.map((line) => {
            const id = normalizeId(line.id);
            const prod = productsById.get(id);

            if (!prod) return { id, qty: line.qty, name: "Prodotto", price: "", image: "", priceCents: 0 };

            return { ...prod, id: normalizeId(prod._id || prod.id), qty: line.qty };
        });
    }, [cartRaw, productsById]);

    // CART ACTIONS
    function addToCart(product) {
        const id = resolveToMongoId(pickProductId(product));
        if (!id) return;

        setCartRaw((prev) => {
            const found = prev.find((x) => normalizeId(x.id) === id);
            const currentQty = found ? Number(found.qty) || 0 : 0;
            const nextQty = getClampedCartQty(id, currentQty + 1, prev);

            if (nextQty <= 0) return prev;

            if (found) {
                if (nextQty === currentQty) return prev;
                return prev.map((x) =>
                    normalizeId(x.id) === id ? { ...x, qty: nextQty } : x
                );
            }

            return [...prev, { id, qty: nextQty }];
        });
    }

    function addToCartQty(product, qty) {
        const id = resolveToMongoId(pickProductId(product));
        if (!id) return;

        const q = Math.max(1, Number(qty) || 1);

        setCartRaw((prev) => {
            const found = prev.find((x) => normalizeId(x.id) === id);
            const currentQty = found ? Number(found.qty) || 0 : 0;
            const nextQty = getClampedCartQty(id, currentQty + q, prev);

            if (nextQty <= 0) return prev;

            if (found) {
                if (nextQty === currentQty) return prev;
                return prev.map((x) =>
                    normalizeId(x.id) === id ? { ...x, qty: nextQty } : x
                );
            }

            return [...prev, { id, qty: nextQty }];
        });
    }

    function inc(productId) {
        const id = normalizeId(productId);

        setCartRaw((prev) => {
            const found = prev.find((x) => normalizeId(x.id) === id);
            if (!found) return prev;

            const currentQty = Number(found.qty) || 1;
            const nextQty = getClampedCartQty(id, currentQty + 1, prev);

            if (nextQty === currentQty) return prev;

            return prev.map((x) =>
                normalizeId(x.id) === id ? { ...x, qty: nextQty } : x
            );
        });
    }

    function dec(productId) {
        const id = normalizeId(productId);
        setCartRaw((prev) =>
            prev.map((x) => (normalizeId(x.id) === id ? { ...x, qty: Math.max(1, x.qty - 1) } : x))
        );
    }

    function removeFromCart(productId) {
        const id = normalizeId(productId);
        setCartRaw((prev) => prev.filter((x) => normalizeId(x.id) !== id));
    }

    function clearCart() {
        setCartRaw([]);
        setCouponCode("");
        setPartnerCouponCode("");
        setOrderNote("");
        try {
            cartStorage.removeItem(couponKey);
            cartStorage.removeItem(partnerCouponKey);
            cartStorage.removeItem(orderNoteKey);
        } catch { }
    }

    // TOTALS
    const totals = useMemo(() => {
        const items = cartRaw.reduce((sum, x) => sum + x.qty, 0);
        const amountCents = cartRaw.reduce((sum, x) => {
            const p = productsById.get(normalizeId(x.id));
            const unit = p ? Number(p.priceCents) || 0 : 0;
            return sum + unit * x.qty;
        }, 0);
        return { items, amountCents };
    }, [cartRaw, productsById]);

    // QUOTE
    const [quote, setQuote] = useState(() => ({
        items: [],
        subtotalCents: totals.amountCents,
        discountCents: 0,
        discountLabel: null,
        shippingCents: null,
        freeShippingThresholdCents: 0,
        totalCents: totals.amountCents,
        discountType: "none",
        couponCodeApplied: null,
        partnerDiscountActive: false,
        partnerCouponCodeApplied: null,
        partnerName: null,
        couponDiscountCents: 0,
        globalDiscountCents: 0,
        bulkDiscountActive: false,
        bulkPiecesCount: 0,
        couponEnabled: true,
        couponDisabledReason: "",
        discountBreakdown: {
            couponDiscountCents: 0,
            globalDiscountCents: 0,
        },
    }));
    const [quoteLoading, setQuoteLoading] = useState(false);
    const [quoteError, setQuoteError] = useState("");
    const [quoteErrors, setQuoteErrors] = useState({});

    useEffect(() => {
        if (!cartRaw.length) {
            setQuote({ subtotalCents: 0, discountCents: 0, discountLabel: null, shippingCents: null, totalCents: 0 });
            setQuoteLoading(false);
            setQuoteError("");
            setQuoteErrors({});
            return;
        }

        if (!user || !token) {
            const subtotalCents = totals.amountCents;
            setQuote({
                items: [],
                subtotalCents,
                discountCents: 0,
                discountLabel: null,
                shippingCents: null,
                freeShippingThresholdCents: 0,
                totalCents: subtotalCents,
                discountType: "none",
                couponCodeApplied: null,
                partnerDiscountActive: false,
                partnerCouponCodeApplied: null,
                partnerName: null,
                couponDiscountCents: 0,
                globalDiscountCents: 0,
                bulkDiscountActive: false,
                bulkPiecesCount: 0,
                couponEnabled: true,
                couponDisabledReason: "",
                discountBreakdown: {
                    couponDiscountCents: 0,
                    globalDiscountCents: 0,
                },
            });
            setQuoteLoading(false);
            setQuoteError("");
            setQuoteErrors({});
            return;
        }

        if (productsLoading) return;
        if (!products.length) return;

        const validItems = cartRaw
            .map((x) => ({ productId: normalizeId(x.id), qty: x.qty }))
            .filter((x) => productsById.has(x.productId));

        if (!validItems.length) return;
        const controller = new AbortController();

        async function fetchQuote() {
            try {
                setQuoteLoading(true);

                const quotePayload = {
                    items: validItems,
                    ...(couponCode && String(couponCode).trim()
                        ? { couponCode: String(couponCode).trim() }
                        : {}),
                    ...(partnerCouponCode && String(partnerCouponCode).trim()
                        ? { partnerCouponCode: String(partnerCouponCode).trim() }
                        : {}),
                };

                const res = await authFetch("/api/orders/quote", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(quotePayload),
                    signal: controller.signal,
                });

                const data = await res.json().catch(() => ({}));

                if (controller.signal.aborted) return;


                if (!res.ok) {
                    const msg =
                        data?.errors?.couponCode ||
                        data?.errors?.partnerCouponCode ||
                        data?.message ||
                        "Quote failed";

                    setQuoteError(msg);
                    setQuoteErrors(
                        data && typeof data.errors === "object" ? data.errors : {}
                    );

                    setQuote({
                        items: [],
                        subtotalCents: totals.amountCents,
                        discountCents: 0,
                        discountLabel: null,
                        shippingCents: null,
                        freeShippingThresholdCents: 0,
                        totalCents: totals.amountCents,
                        discountType: "none",
                        couponCodeApplied: null,
                        partnerDiscountActive: false,
                        partnerCouponCodeApplied: null,
                        partnerName: null,
                        partnerAssociationActive: false,
                        partnerActivationEligible: false,
                        couponDiscountCents: 0,
                        globalDiscountCents: 0,
                        bulkDiscountActive: false,
                        bulkPiecesCount: 0,
                        couponEnabled: true,
                        couponDisabledReason: "",
                        discountBreakdown: {
                            couponDiscountCents: 0,
                            globalDiscountCents: 0,
                        },
                    });

                    return;
                }

                const bd = data && typeof data.discountBreakdown === "object" ? data.discountBreakdown : {};
                const couponDiscountCents = Number(data?.couponDiscountCents ?? bd?.couponDiscountCents) || 0;
                const globalDiscountCents = Number(data?.globalDiscountCents ?? bd?.globalDiscountCents) || 0;

                setQuoteError("");
                setQuoteErrors({});
                setQuote({
                    items: Array.isArray(data.items) ? data.items : [],
                    subtotalCents: Number(data.subtotalCents) || 0,
                    discountCents: Number(data.discountCents) || 0,
                    discountLabel: data.discountLabel ?? null,

                    shippingCents:
                        data.shippingCents == null
                            ? null
                            : Number.isFinite(Number(data.shippingCents))
                                ? Number(data.shippingCents)
                                : null,

                    freeShippingThresholdCents: Number.isFinite(Number(data.freeShippingThresholdCents))
                        ? Number(data.freeShippingThresholdCents)
                        : 0,
                    totalCents: Number.isFinite(Number(data.totalCents))
                        ? Number(data.totalCents)
                        : Math.max(0, (Number(data.subtotalCents) || 0) - (Number(data.discountCents) || 0)),
                    discountType: data.discountType || "none",
                    couponCodeApplied: data.couponCodeApplied || null,
                    partnerDiscountActive: !!data.partnerDiscountActive,
                    partnerCouponCodeApplied: data.partnerCouponCodeApplied || null,
                    partnerName: data.partnerName || null,
                    couponDiscountCents,
                    globalDiscountCents,
                    bulkDiscountActive: !!data.bulkDiscountActive,
                    bulkPiecesCount: Number(data.bulkPiecesCount) || 0,
                    couponEnabled: data.couponEnabled !== false,
                    couponDisabledReason: String(data.couponDisabledReason || "").trim(),
                    discountBreakdown: { couponDiscountCents, globalDiscountCents },
                });
            } catch (err) {
                if (err?.code === "SESSION_EXPIRED") return;
                if (err.name !== "AbortError") {
                    setQuoteError(err.message || "Errore quote");
                    setQuoteErrors({});
                }

            } finally {
                if (!controller.signal.aborted) {
                    setQuoteLoading(false);
                }
            }

        }

        fetchQuote();
        return () => controller.abort();
    }, [
        cartRaw,
        totals.amountCents,
        user,
        token,
        couponCode,
        partnerCouponCode,
        productsLoading,
        products.length,
    ]);

    // ORDERS / ADDRESSES
    async function createOrder(payload) {
        if (!apiBase) throw new Error("VITE_API_URL mancante");
        if (!token) throw new Error("Non autenticato");

        const items = cartRaw.filter(isCartLineValid).map((x) => ({ productId: resolveToMongoId(x.id), qty: x.qty }));

        const res = await authFetch("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                items,
                ...(payload || {}),
                ...(couponCode && String(couponCode).trim()
                    ? { couponCode: String(couponCode).trim() }
                    : {}),
                ...(partnerCouponCode && String(partnerCouponCode).trim()
                    ? { partnerCouponCode: String(partnerCouponCode).trim() }
                    : {}),
            }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err = new Error(data?.message || "Errore creazione ordine");
            err.details = data;
            throw err;
        }
        return data;
    }

    async function fetchMyOrders() {
        if (!apiBase) throw new Error("VITE_API_URL mancante");
        if (!token) throw new Error("Non autenticato");
        const res = await authFetch("/api/orders/me");
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.message || "Errore caricamento ordini");
        return data.orders || [];
    }

    async function fetchMyAddresses() {
        if (!apiBase) throw new Error("VITE_API_URL mancante");
        if (!token) throw new Error("Non autenticato");
        const res = await authFetch("/api/addresses/me");
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.message || "Errore caricamento indirizzi");
        return data.addresses || [];
    }

    async function createAddress(payload) {
        if (!apiBase) throw new Error("VITE_API_URL mancante");
        if (!token) throw new Error("Non autenticato");

        const res = await authFetch("/api/addresses", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err = new Error(data?.message || "Creazione indirizzo fallita");
            err.details = data;
            throw err;
        }
        return data.address;
    }

    async function updateAddress(addressId, payload) {
        if (!apiBase) throw new Error("VITE_API_URL mancante");
        if (!token) throw new Error("Non autenticato");

        const res = await authFetch(`/api/addresses/${addressId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err = new Error(data?.message || "Modifica indirizzo fallita");
            err.details = data;
            throw err;
        }

        return data.address || null;
    }

    async function setDefaultAddress(addressId) {
        if (!apiBase) throw new Error("VITE_API_URL mancante");
        if (!token) throw new Error("Non autenticato");

        const res = await authFetch(`/api/addresses/${addressId}/default`, { method: "PATCH" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err = new Error(data?.message || "Impostazione indirizzo default fallita");
            err.details = data;
            throw err;
        }
        return data.addresses || data.address || null;
    }

    async function deleteAddress(addressId) {
        if (!apiBase) throw new Error("VITE_API_URL mancante");
        if (!token) throw new Error("Non autenticato");

        const res = await authFetch(`/api/addresses/${addressId}`, {
            method: "DELETE",
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err = new Error(data?.message || "Eliminazione indirizzo fallita");
            err.details = data;
            throw err;
        }

        return data.address || data.addresses || null;
    }

    const value = useMemo(
        () => ({
            products,
            productsLoading,
            productsError,

            cart,
            addToCart,
            addToCartQty,
            inc,
            dec,
            removeFromCart,
            clearCart,

            totals,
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

            createOrder,
            fetchMyOrders,
            fetchMyAddresses,
            createAddress,
            updateAddress,
            deleteAddress,
            setDefaultAddress,

            user,
            logout: authLogout,
        }),
        [
            products,
            productsLoading,
            productsError,
            cart,
            totals,
            quote,
            quoteLoading,
            quoteError,
            quoteErrors,
            couponCode,
            partnerCouponCode,
            orderNote,
            user,
            authLogout,
        ]
    );

    return <ShopContext.Provider value={value}>{children}</ShopContext.Provider>;
}

export function useShop() {
    const ctx = useContext(ShopContext);
    if (!ctx) throw new Error("useShop deve essere usato dentro <ShopProvider />");
    return ctx;
}