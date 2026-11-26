import { useEffect, useMemo, useState } from "react";
import { useParams, Link, useLocation, useNavigate } from "react-router-dom";
import { useShop } from "../context/ShopContext";
import BrandSpinner from "../components/BrandSpinner";
import { formatEURFromCents } from "../utils/money";
import { useAuth } from "../context/AuthContext";
import Seo from "../../components/Seo";

import "./ProductDetailShop.css";

export default function ProductDetailShop() {
    const apiBase = import.meta.env.VITE_API_URL;
    const siteUrl = String(import.meta.env.VITE_SITE_URL || "https://qbeautyshop.it").replace(/\/+$/, "");

    const { id } = useParams();
    const location = useLocation();
    const navigate = useNavigate();
    const { addToCartQty, cart, products } = useShop();
    const { user } = useAuth();

    const [product, setProduct] = useState(null);
    const [qty, setQty] = useState(1);

    const isPiva = user?.customerType === "piva";


    const SET_PRODUCT_ID = "SET EXPERIENCE";
    const KIT_PRODUCT_ID = "KIT SALON EXPERIENCE";

    const SET_ID_NORM = SET_PRODUCT_ID.trim().toLowerCase();
    const KIT_ID_NORM = KIT_PRODUCT_ID.trim().toLowerCase();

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

    function getProductStockQty(p) {
        const n = Number(p?.stockQty);
        if (!Number.isFinite(n)) return 0;
        return Math.max(0, Math.floor(n));
    }

    function getCartQtyForProduct(p) {
        const keys = [
            p?.id,
            p?.productId,
            p?._id,
        ]
            .filter(Boolean)
            .map((x) => String(x));

        const found = cart.find((item) => keys.includes(String(item?.id || "")));
        return found?.qty ?? 0;
    }

    function findProductByProductId(productId) {
        const wanted = normalizeProductKey(productId);
        return (
            products.find((p) => normalizeProductKey(p?.productId || p?.id) === wanted) || null
        );
    }


    function getBundleComponentIds(p) {
        const pid = normalizeProductKey(p?.productId || p?.id);

        if (pid === normalizeProductKey(SET_PRODUCT_ID)) {
            return SET_COMPONENT_IDS;
        }

        if (pid === normalizeProductKey(KIT_PRODUCT_ID)) {
            return KIT_COMPONENT_IDS;
        }

        return null;
    }

    function getCartQtyForBundle(bundleProductId) {
        const bundle = findProductByProductId(bundleProductId);
        return bundle ? getCartQtyForProduct(bundle) : 0;
    }

    function getBundleBaseAvailableQty(bundleProduct) {
        const componentIds = getBundleComponentIds(bundleProduct);
        if (!componentIds) return 0;

        const values = componentIds.map((componentId) => {
            const component = findProductByProductId(componentId);

            if (!component || component.isActive === false) {
                return 0;
            }

            return getProductStockQty(component);
        });

        return Math.min(...values);
    }

    function getRemainingComponentQty(componentId) {
        const component = findProductByProductId(componentId);

        if (!component || component.isActive === false) {
            return 0;
        }

        const key = normalizeProductKey(componentId);
        const stockQty = getProductStockQty(component);
        const singleQty = getCartQtyForProduct(component);

        const setQty = SET_COMPONENT_IDS.some(
            (id) => normalizeProductKey(id) === key
        )
            ? getCartQtyForBundle(SET_PRODUCT_ID)
            : 0;

        const kitQty = KIT_COMPONENT_IDS.some(
            (id) => normalizeProductKey(id) === key
        )
            ? getCartQtyForBundle(KIT_PRODUCT_ID)
            : 0;

        return Math.max(
            0,
            stockQty - singleQty - setQty - kitQty
        );
    }

    function getBundleAvailableQty(bundleProduct) {
        const componentIds = getBundleComponentIds(bundleProduct);
        if (!componentIds) return 0;

        return Math.min(
            ...componentIds.map((componentId) =>
                getRemainingComponentQty(componentId)
            )
        );
    }

    const badgeObj = product?.badge;
    const badgeTextRaw = badgeObj?.enabled
        ? (isPiva ? badgeObj?.pivaText : badgeObj?.privateText)
        : null;

    const badgeText = String(badgeTextRaw || "").trim();
    const showBadge = !!badgeText;

    const badgeStyle = showBadge
        ? {
            backgroundColor: String(badgeObj?.bgColor || "#e53935"),
            color: String(badgeObj?.textColor || "#ffffff"),
        }
        : undefined;

    const productKey = String(
        product?.productId || product?.id || ""
    ).trim().toLowerCase();

    const isSet = productKey === SET_ID_NORM;
    const isKit = productKey === KIT_ID_NORM;
    const isBundle = isSet || isKit;

    const inCartQty = product ? getCartQtyForProduct(product) : 0;
    const stockQty = getProductStockQty(product);

    const setBaseAvailableQty = isBundle
        ? (products.length ? getBundleBaseAvailableQty(product) : 0)
        : null;

    const available = !product
        ? 0
        : products.length
            ? (
                isBundle
                    ? getBundleAvailableQty(product)
                    : getRemainingComponentQty(
                        product.productId || product.id
                    )
            )
            : (
                isBundle
                    ? 0
                    : Math.max(0, stockQty - inCartQty)
            );

    const pivaPriceForValidation =
        product?.pivaPriceCents == null ||
            product?.pivaPriceCents === ""
            ? NaN
            : Number(product.pivaPriceCents);

    const missingPivaPrice =
        isBundle &&
        isPiva &&
        (
            !Number.isInteger(pivaPriceForValidation) ||
            pivaPriceForValidation < 0
        );

    const isOut = available <= 0 || missingPivaPrice;

    const maxReachedInCart = !missingPivaPrice && (
        isBundle
            ? (setBaseAvailableQty > 0 && available <= 0)
            : (stockQty > 0 && available <= 0)
    );

    const pivaPriceRaw = product?.pivaPriceCents;

    const pivaPriceCents =
        pivaPriceRaw == null || pivaPriceRaw === ""
            ? null
            : Number(pivaPriceRaw);

    const hasValidPivaPrice =
        pivaPriceCents !== null &&
        Number.isFinite(pivaPriceCents) &&
        pivaPriceCents >= 0;

    const basePriceCents =
        isBundle && isPiva && hasValidPivaPrice
            ? Math.trunc(pivaPriceCents)
            : Number(product?.priceCents || 0);

    const salePriceCents = product?.salePriceCents == null
        ? NaN
        : Number(product.salePriceCents);

    const saleApplied =
        Boolean(product?.saleEnabled) &&
        Number.isInteger(salePriceCents) &&
        salePriceCents >= 0 &&
        (
            isBundle
                ? salePriceCents <= basePriceCents
                : salePriceCents < basePriceCents
        );

    const displayPriceCents = saleApplied
        ? Math.trunc(salePriceCents)
        : Math.trunc(basePriceCents);

    const oldPriceCents = saleApplied
        ? Math.trunc(basePriceCents)
        : (
            Number.isFinite(Number(product?.compareAtPriceCents)) &&
                Number(product.compareAtPriceCents) > displayPriceCents
                ? Math.trunc(Number(product.compareAtPriceCents))
                : null
        );

    const images = useMemo(() => {
        const cover = String(product?.imageUrl || "").trim();
        const gallery = Array.isArray(product?.galleryImageUrls) ? product.galleryImageUrls : [];

        const all = [cover, ...gallery]
            .map((s) => String(s || "").trim())
            .filter(Boolean);

        const seen = new Set();
        const out = [];
        for (const u of all) {
            if (!seen.has(u)) {
                seen.add(u);
                out.push(u);
            }
        }
        return out;
    }, [product]);

    const canonicalProductId = String(
        product?.productId || id || ""
    ).trim();

    const canonicalPath = `/shop/product/${encodeURIComponent(canonicalProductId)}`;
    const productUrl = `${siteUrl}${canonicalPath}`;



    const productSeoOverrides = {
        "CREMA IDRATANTE CHERATOLITICA": {
            title: "Crema Cheratolitica Piedi con Urea 10%",
            description:
                "Crema cheratolitica per piedi con urea al 10%. Idrata, esfolia e aiuta a prevenire secchezza e ispessimenti cutanei. Ideale anche per le mani.",
        },
        "BURRO EMOLLIENTE": {
            title: "Burro Emolliente Piedi e Mani per Pelle Secca",
            description:
                "Burro emolliente per piedi e mani con karité e cacao. Nutre, ammorbidisce e aiuta a proteggere la pelle secca, favorendo idratazione ed elasticità.",
        },

        "SPRAY IGIENIZZANTE": {
            title: "Spray Igienizzante Piedi e Mani",
            description:
                "Spray igienizzante per piedi e mani con camomilla e malva. Rinfresca, contrasta i cattivi odori, ammorbidisce e leviga la pelle. Ideale per la pedicure.",
        },


        "KERATO5": {
            title: "KERATO5 Gel Cheratolitico per Unghie e Cuticole",
            description:
                "KERATO5 è un gel cheratolitico con urea e acido salicilico. Ammorbidisce cuticole e ispessimenti intorno alle unghie di mani e piedi. 5 azioni in 1, 50 ml.",
        },


    };

    const productSeo = productSeoOverrides[
        normalizeProductKey(product?.productId || product?.id)
    ];

    const seoTitle = productSeo?.title ||
        (product?.name ? `${product.name}` : "Prodotto Q•BEAUTY");

    const seoDescription = productSeo?.description ||
        String(
            product?.shortDesc ||
            product?.description ||
            "Prodotto professionale Q•BEAUTY per pedicure e cura del piede."
        )
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 160);



    const seoImage = images[0] || "/img/last.jpg";

    const schemaImages = (images.length ? images : [seoImage]).map((img) => {
        const raw = String(img || "").trim();
        if (!raw) return `${siteUrl}/img/last.jpg`;
        if (/^https?:\/\//i.test(raw)) return raw;
        return `${siteUrl}${raw.startsWith("/") ? raw : `/${raw}`}`;
    });


    const seoStockQty = !product
        ? 0
        : isBundle
            ? (products.length ? getBundleBaseAvailableQty(product) : 0)
            : stockQty;

    const seoBasePriceCents = Number(product?.priceCents || 0);

    const seoSaleApplied =
        Boolean(product?.saleEnabled) &&
        Number.isInteger(salePriceCents) &&
        salePriceCents >= 0 &&
        (
            isBundle
                ? salePriceCents <= seoBasePriceCents
                : salePriceCents < seoBasePriceCents
        );

    const seoPriceCents = seoSaleApplied
        ? Math.trunc(salePriceCents)
        : Math.trunc(seoBasePriceCents);



    const productStructuredData = product
        ? {
            "@context": "https://schema.org",
            "@type": "Product",
            name: product.name,
            description: String(product?.shortDesc || product?.description || "").trim(),
            image: schemaImages,
            sku: String(product?.productId || product?.id || id || "")
                .trim()
                .replace(/\s+/g, "-"),
            brand: {
                "@type": "Brand",
                name: "Q•BEAUTY",
            },
            offers: {
                "@type": "Offer",
                url: productUrl,
                priceCurrency: "EUR",
                price: (seoPriceCents / 100).toFixed(2),

                availability:
                    seoStockQty > 0
                        ? "https://schema.org/InStock"
                        : "https://schema.org/OutOfStock",

                itemCondition: "https://schema.org/NewCondition",
            },
        }
        : null;

    function pickNextValidIndex(fromIdx, dir) {
        if (!images.length) return -1;

        for (let step = 1; step <= images.length; step++) {
            const idx = (fromIdx + dir * step + images.length) % images.length;
            if (!imgErrors[idx]) return idx;
        }
        return -1;
    }

    function goPrev() {
        const next = pickNextValidIndex(activeImgIdx, -1);
        if (next >= 0) setActiveImgIdx(next);
    }

    function goNext() {
        const next = pickNextValidIndex(activeImgIdx, +1);
        if (next >= 0) setActiveImgIdx(next);
    }

    function onImgError(idx) {
        setImgErrors((prev) => ({ ...prev, [idx]: true }));

        const next = pickNextValidIndex(idx, +1);
        if (next >= 0) setActiveImgIdx(next);
    }

    useEffect(() => {
        setQty((prev) => {
            const n = Math.max(1, Number(prev) || 1);
            if (available <= 0) return 1;
            return Math.min(n, available);
        });
    }, [available]);

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    const [activeImgIdx, setActiveImgIdx] = useState(0);
    const [imgErrors, setImgErrors] = useState({});


    useEffect(() => {
        let alive = true;

        async function load() {
            setLoading(true);
            setError("");
            setProduct(null);
            setActiveImgIdx(0);
            setImgErrors({});
            setQty(1);

            try {
                const res = await fetch(`${apiBase}/api/products/${encodeURIComponent(id)}`);
                const data = await res.json().catch(() => ({}));

                if (!alive) return;

                if (res.status === 404) {
                    setProduct(null);
                    return;
                }

                if (!res.ok) throw new Error(data?.message || "Errore caricamento prodotto");

                const found = data.product;

                setProduct(found ? { ...found, id: found.productId } : null);

            } catch (err) {
                if (!alive) return;
                setError(err.message || "Errore caricamento prodotto");
            } finally {
                if (!alive) return;
                setLoading(false);
            }
        }

        load();
        return () => {
            alive = false;
        };
    }, [apiBase, id]);

    useEffect(() => {
        if (!images.length) {
            setActiveImgIdx(0);
            return;
        }
        if (activeImgIdx >= images.length) {
            setActiveImgIdx(0);
        }
    }, [images.length, activeImgIdx]);

    function handleAdd() {
        if (!product) return;
        const q = Math.max(1, Number(qty) || 1);
        const safeQ = Math.min(q, available);

        if (safeQ <= 0) return;

        const productToAdd = {
            ...product,
            priceCents: displayPriceCents,
        };
        addToCartQty(productToAdd, safeQ);
        setQty(1);
    }

    if (loading) {
        return (
            <>
                <Seo
                    title="Carico prodotto | Q•BEAUTY"
                    description="Scheda prodotto Q•BEAUTY in caricamento."
                    canonical={canonicalPath}
                />
                <BrandSpinner text="Carico il prodotto..." />
            </>
        );
    }

    if (error) {
        return (
            <>
                <Seo
                    title="Errore prodotto | Q•BEAUTY"
                    description="Si è verificato un errore nel caricamento del prodotto."
                    canonical={canonicalPath}
                    noindex
                />
                <div className="shop-page">
                    <div className="container py-4">
                        <div className="alert alert-danger py-2" role="alert">
                            {error}
                        </div>
                        <Link to="/shop" className="btn btn-outline-light">Torna allo shop</Link>
                    </div>
                </div>
            </>
        );
    }

    if (!product) {
        return (
            <>
                <Seo
                    title="Prodotto non trovato | Q•BEAUTY"
                    description="Il prodotto richiesto non è disponibile."
                    canonical={canonicalPath}
                    noindex
                />
                <div className="container py-4">
                    <p>Prodotto non trovato.</p>
                    <Link to="/shop" className="btn btn-outline-light">Torna allo shop</Link>
                </div>
            </>
        );
    }

    return (
        <>
            <Seo
                title={seoTitle}
                description={seoDescription}
                canonical={canonicalPath}
                image={seoImage}
                structuredData={productStructuredData}
            />

            <div className="shop-page">
                <div className="container py-4 product-detail">

                    <Link
                        to={location.state?.fromHome === true ? "/" : "/shop"}
                        state={
                            location.state?.fromHome === true
                                ? { scrollToProducts: true }
                                : undefined
                        }
                        className="btn shop-btn-outline mb-3"
                    >
                        ← Indietro
                    </Link>

                    <div className="card shop-card product-detail-card">
                        <div className="product-detail-grid">

                            <div className="product-detail-media-row">
                                {/* FOTO */}
                                <div className="product-detail-media">
                                    {images.length > 0 ? (
                                        <div style={{ position: "relative" }}>
                                            {showBadge ? (
                                                <div className="product-detail-badge" style={badgeStyle}>
                                                    {badgeText}
                                                </div>
                                            ) : null}

                                            <img
                                                src={images[activeImgIdx]}
                                                alt={product.name}
                                                className="product-detail-img"
                                                onError={() => onImgError(activeImgIdx)}
                                            />

                                            {images.length > 1 ? (
                                                <div
                                                    style={{
                                                        position: "absolute",
                                                        left: 10,
                                                        right: 10,
                                                        top: "50%",
                                                        transform: "translateY(-50%)",
                                                        display: "flex",
                                                        justifyContent: "space-between",
                                                        pointerEvents: "none",
                                                    }}
                                                >
                                                    <button
                                                        type="button"
                                                        className="btn btn-sm product-detail-nav-btn"
                                                        onClick={goPrev}
                                                        style={{ pointerEvents: "auto" }}
                                                        aria-label="Immagine precedente"
                                                    >
                                                        ‹
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="btn btn-sm product-detail-nav-btn"
                                                        onClick={goNext}
                                                        style={{ pointerEvents: "auto" }}
                                                        aria-label="Immagine successiva"
                                                    >
                                                        ›
                                                    </button>
                                                </div>
                                            ) : null}
                                        </div>
                                    ) : (
                                        <div className="product-detail-img product-detail-img-fallback d-flex align-items-center justify-content-center">
                                            <span className="text-muted" style={{ fontSize: 13 }}>
                                                Nessuna immagine
                                            </span>
                                        </div>
                                    )}
                                </div>

                                {/* THUMBS */}
                                {images.length > 1 ? (
                                    <div className="product-detail-thumbs-row">
                                        {images.map((url, idx) => {
                                            const isActive = idx === activeImgIdx;
                                            const isBroken = !!imgErrors[idx];
                                            if (isBroken) return null;

                                            return (
                                                <button
                                                    key={url + idx}
                                                    type="button"
                                                    className={`btn btn-sm ${isActive ? "btn-light" : "btn-outline-light"}`}
                                                    onClick={() => setActiveImgIdx(idx)}
                                                    style={{ padding: 0, width: 44, height: 44, overflow: "hidden" }}
                                                    aria-label={`Vai a immagine ${idx + 1}`}
                                                >
                                                    <img
                                                        src={url}
                                                        alt=""
                                                        style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                                                        onError={() => onImgError(idx)}
                                                    />
                                                </button>
                                            );
                                        })}
                                    </div>
                                ) : null}

                                {/* BOTTONI */}
                                <div className="product-detail-media-side">
                                    <div className="product-detail-actions product-detail-actions--side">
                                        <div className="product-detail-qty">
                                            <label className="form-label mb-0">Quantità</label>
                                            <input
                                                type="number"
                                                className="form-control product-detail-qty-input"
                                                min={1}
                                                max={available > 0 ? available : undefined}
                                                value={qty}
                                                disabled={isOut}
                                                onChange={(e) => {
                                                    const v = Math.max(1, Number(e.target.value) || 1);
                                                    setQty(available > 0 ? Math.min(v, available) : 1);
                                                }}
                                            />

                                            {maxReachedInCart ? (
                                                <div className="text-warning mt-2" style={{ fontSize: 13 }}>
                                                    Hai già raggiunto la quantità massima disponibile per questo prodotto.
                                                </div>
                                            ) : null}
                                        </div>

                                        <button
                                            type="button"
                                            className="btn shop-btn-primary"
                                            onClick={handleAdd}
                                            disabled={isOut}
                                        >

                                            {missingPivaPrice
                                                ? "Prezzo P.IVA non disponibile"
                                                : isBundle
                                                    ? setBaseAvailableQty <= 0
                                                        ? "Esaurito"
                                                        : maxReachedInCart
                                                            ? "Quantità massima raggiunta"
                                                            : "Aggiungi al carrello"
                                                    : stockQty <= 0
                                                        ? "Esaurito"
                                                        : maxReachedInCart
                                                            ? "Quantità massima raggiunta"
                                                            : "Aggiungi al carrello"}
                                        </button>

                                        <Link to="/shop/cart" className="btn shop-btn-outline">
                                            Vai al carrello
                                        </Link>
                                    </div>
                                </div>
                            </div>

                            {/* CONTENT */}
                            <div className="product-detail-content">
                                <div className="product-detail-top">
                                    <div>
                                        <h1 className="product-detail-title mb-1">{product.name}</h1>

                                        {product.shortDesc ? (
                                            <div className="text-muted" style={{ fontSize: 14, lineHeight: 1.35 }}>
                                                {product.shortDesc}
                                            </div>
                                        ) : null}

                                        <div className="text-muted" style={{ fontSize: 13 }}>
                                            {inCartQty > 0 ? (
                                                <span>Nel carrello: <b>{inCartQty}</b></span>
                                            ) : null}
                                        </div>
                                    </div>

                                    <div className="product-detail-price">
                                        {missingPivaPrice ? (
                                            <div className="product-detail-price-now text-muted">
                                                Prezzo P.IVA non disponibile
                                            </div>
                                        ) : oldPriceCents ? (

                                            <div className="product-detail-price-row">
                                                <div className="product-detail-price-old">
                                                    {formatEURFromCents(oldPriceCents)}
                                                </div>

                                                <div className="product-detail-price-now">
                                                    {formatEURFromCents(displayPriceCents)}
                                                </div>

                                                {saleApplied ? (
                                                    <div className="product-detail-price-sale-label">
                                                        Promo
                                                    </div>
                                                ) : null}
                                            </div>
                                        ) : (
                                            <div className="product-detail-price-now">
                                                {formatEURFromCents(displayPriceCents)}
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {product.description ? (
                                    <div className="product-detail-block">
                                        <h5 className="product-detail-block-title">Descrizione</h5>
                                        <p className="mb-0">{product.description}</p>
                                    </div>
                                ) : null}

                                {Array.isArray(product.howTo) && product.howTo.length > 0 ? (
                                    <div className="product-detail-block">
                                        <h5 className="product-detail-block-title">Come si usa</h5>
                                        <ul className="mb-0 product-detail-howto-list">
                                            {product.howTo.map((step, i) => (
                                                <li key={i}>{step}</li>
                                            ))}
                                        </ul>
                                    </div>
                                ) : null}

                                {Array.isArray(product.ingredients) && product.ingredients.length > 0 ? (
                                    <div className="product-detail-block">
                                        <h5 className="product-detail-block-title">Ingredienti</h5>
                                        <ul className="mb-0">
                                            {product.ingredients.map((ing, i) => (
                                                <li key={i}>{ing}</li>
                                            ))}
                                        </ul>
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </>
    );
}
