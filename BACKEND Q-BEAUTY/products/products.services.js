
const mongoose = require("mongoose");
const Product = require("./products.schema");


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


const BUNDLE_COMPONENTS_BY_KEY = new Map([
    [normalizeProductKey(SET_PRODUCT_ID), SET_COMPONENT_IDS],
    [normalizeProductKey(KIT_PRODUCT_ID), KIT_COMPONENT_IDS],
]);

function getBundleComponentIds(productId) {
    return BUNDLE_COMPONENTS_BY_KEY.get(
        normalizeProductKey(productId)
    ) || null;
}

function applyBundleAvailability(products, componentProducts = products) {
    const list = Array.isArray(products) ? products : [];

    const byProductId = new Map(
        (Array.isArray(componentProducts) ? componentProducts : []).map(
            (p) => [normalizeProductKey(p?.productId), p]
        )
    );

    return list.map((p) => {
        const componentIds = getBundleComponentIds(p?.productId);

        if (!componentIds) return p;

        const stockQty = Math.min(
            ...componentIds.map((id) => {
                const component = byProductId.get(
                    normalizeProductKey(id)
                );

                const stock = Number(component?.stockQty);

                return component?.isActive && Number.isFinite(stock)
                    ? Math.max(0, Math.floor(stock))
                    : 0;
            })
        );

        return {
            ...p,
            stockQty,
        };
    });
}



async function listActiveProducts() {
    const products = await Product.find({ isActive: true })
        .sort({ sortOrder: 1, name: 1 })
        .lean();

    return applyBundleAvailability(products);
}


async function getProductsByIds(productIds) {
    const ids = [...new Set(productIds)].map(String).filter(Boolean);
    if (ids.length === 0) return [];

    const objectIds = ids
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
        .map((id) => new mongoose.Types.ObjectId(id));

    const slugs = ids.filter((id) => !mongoose.Types.ObjectId.isValid(id));

    const products = await Product.find({
        isActive: true,
        $or: [
            ...(objectIds.length ? [{ _id: { $in: objectIds } }] : []),
            ...(slugs.length ? [{ productId: { $in: slugs } }] : []),
        ],
    }).lean();


    const requiredComponentIds = [
        ...new Set(
            products.flatMap(
                (p) => getBundleComponentIds(p?.productId) || []
            )
        ),
    ];

    if (!requiredComponentIds.length) {
        return products;
    }

    const componentProducts = await Product.find({
        isActive: true,
        productId: { $in: requiredComponentIds },
    }).lean();

    return applyBundleAvailability(products, componentProducts);

}

function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildIdQuery(idOrProductId) {
    const raw = String(idOrProductId || "").trim();
    if (!raw) return null;

    if (mongoose.Types.ObjectId.isValid(raw)) {
        return { _id: raw };
    }
    return { productId: raw };
}

function normalizeOptionalString(v) {
    if (v === undefined) return undefined;
    if (v === null) return null;
    const s = String(v).trim();
    return s ? s : null;
}

function normalizeOptionalCents(v) {
    if (v === undefined) return undefined;
    if (v === null) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return NaN;
    return Math.trunc(n);
}

function normalizeStringArray(v) {
    if (v === undefined) return undefined;
    if (v === null) return [];
    if (!Array.isArray(v)) return null;
    return v.map((x) => String(x).trim()).filter(Boolean);
}

const MAX_MEDIA_URL_LENGTH = 2048;
const MAX_GALLERY_IMAGE_URLS = 12;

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

function normalizeMediaUrl(v) {
    if (v === undefined) return undefined;
    if (v === null) return null;
    const s = String(v).trim();
    return s ? s : null;
}

function normalizeMediaUrlArray(v) {
    if (v === undefined) return undefined;
    if (v === null) return [];
    if (!Array.isArray(v)) return null;

    const out = [];
    const seen = new Set();

    for (const item of v) {
        const s = normalizeMediaUrl(item);
        if (!s) continue;
        if (seen.has(s)) continue;
        seen.add(s);
        out.push(s);
    }

    return out;
}

function hasAllowedImageExtension(pathname) {
    const p = String(pathname || "").toLowerCase();
    if (!p || p.endsWith("/")) return false;

    for (const ext of ALLOWED_MEDIA_EXTENSIONS) {
        if (p.endsWith(ext)) return true;
    }
    return false;
}

function validateOptionalUrl(url) {
    if (url === undefined) return true;
    if (url === null) return true;

    const s = String(url).trim();
    if (!s) return true;
    if (s.length > MAX_MEDIA_URL_LENGTH) return false;

    try {
        const u = new URL(s);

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

function validateHttpUrlString(s) {
    const raw = String(s ?? "").trim();
    if (!raw) return false;
    return validateOptionalUrl(raw);
}

function validateHttpUrlArray(arr) {
    if (arr === undefined) return true;
    if (arr === null) return true;
    if (!Array.isArray(arr)) return false;
    if (arr.length > MAX_GALLERY_IMAGE_URLS) return false;

    for (const s of arr) {
        if (!validateHttpUrlString(s)) return false;
    }
    return true;
}

function isPlainObject(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
}

function badgeReset() {
    return {
        enabled: false,
        privateText: null,
        pivaText: null,
        bgColor: null,
        textColor: null,
    };
}

function normalizeBadgeForCreate(v) {
    if (v === undefined) return undefined;
    if (v === null) return badgeReset();
    if (!isPlainObject(v)) return null;

    const enabled = v.enabled === undefined ? false : Boolean(v.enabled);

    const privateText = normalizeOptionalString(v.privateText);
    const pivaText = normalizeOptionalString(v.pivaText);

    const bgColor = normalizeOptionalString(v.bgColor);
    const textColor = normalizeOptionalString(v.textColor);

    return {
        enabled,
        privateText: privateText ?? null,
        pivaText: pivaText ?? null,
        bgColor: bgColor ?? null,
        textColor: textColor ?? null,
    };
}

async function getActiveProductById(idOrProductId) {
    const query = buildIdQuery(idOrProductId);
    if (!query) {
        const err = new Error("Product id required");
        err.status = 400;
        throw err;
    }

    const product = await Product.findOne({ ...query, isActive: true }).lean();
    if (!product) {
        const err = new Error("Product not found");
        err.status = 404;
        throw err;
    }


    const componentIds = getBundleComponentIds(product.productId);

    if (!componentIds) {
        return product;
    }

    const componentProducts = await Product.find({
        isActive: true,
        productId: { $in: componentIds },
    }).lean();

    return applyBundleAvailability([product], componentProducts)[0];

}

async function adminGetProductById(idOrProductId) {
    const query = buildIdQuery(idOrProductId);
    if (!query) {
        const err = new Error("Product id required");
        err.status = 400;
        throw err;
    }

    const product = await Product.findOne(query).lean();
    if (!product) {
        const err = new Error("Product not found");
        err.status = 404;
        throw err;
    }
    return product;
}

async function adminListProducts({ page = 1, limit = 20, q } = {}) {
    const filter = {};

    if (q) {
        const query = String(q).trim();
        if (query) {
            const rx = new RegExp(escapeRegExp(query), "i");
            filter.$or = [{ name: rx }, { productId: rx }];
        }
    }

    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const skip = (safePage - 1) * safeLimit;

    const total = await Product.countDocuments(filter);

    const products = await Product.find(filter)
        .sort({ sortOrder: 1, name: 1 })
        .skip(skip)
        .limit(safeLimit)
        .lean();

    return {
        page: safePage,
        limit: safeLimit,
        total,
        pages: Math.max(1, Math.ceil(total / safeLimit)),
        products,
    };
}

async function createProduct(payload) {
    const errors = {};

    const productId = payload?.productId == null ? "" : String(payload.productId).trim();
    const name = payload?.name == null ? "" : String(payload.name).trim();


    const priceCents = Number(payload?.priceCents);
    const pivaPriceNorm = normalizeOptionalCents(payload?.pivaPriceCents);
    const compareAtNorm = normalizeOptionalCents(payload?.compareAtPriceCents);


    const saleEnabled = payload?.saleEnabled === undefined ? false : Boolean(payload.saleEnabled);
    const salePriceNorm = normalizeOptionalCents(payload?.salePriceCents);
    const saleBlocksCustomerDiscounts =
        payload?.saleBlocksCustomerDiscounts === undefined
            ? true
            : Boolean(payload.saleBlocksCustomerDiscounts);
    const saleBlocksCoupons =
        payload?.saleBlocksCoupons === undefined
            ? true
            : Boolean(payload.saleBlocksCoupons);

    const stockQty = Number(payload?.stockQty);
    const isActive = payload?.isActive === undefined ? true : Boolean(payload.isActive);

    const sortOrderRaw = payload?.sortOrder;
    const sortOrder =
        sortOrderRaw === undefined || sortOrderRaw === null || sortOrderRaw === ""
            ? 9999
            : Number(sortOrderRaw);

    const imageUrl = normalizeMediaUrl(payload?.imageUrl);
    const galleryNorm = normalizeMediaUrlArray(payload?.galleryImageUrls);
    const shortDesc = normalizeOptionalString(payload?.shortDesc);
    const description = normalizeOptionalString(payload?.description);

    const howToNorm = normalizeStringArray(payload?.howTo);
    const ingredientsNorm = normalizeStringArray(payload?.ingredients);

    const badgeNorm = normalizeBadgeForCreate(payload?.badge);

    if (!productId) errors.productId = "productId richiesto";
    if (!name) errors.name = "name richiesto";

    if (!Number.isFinite(priceCents) || priceCents < 0) errors.priceCents = "priceCents non valido";

    if (payload?.pivaPriceCents !== undefined && Number.isNaN(pivaPriceNorm)) {
        errors.pivaPriceCents = "pivaPriceCents non valido";
    }

    if (payload?.compareAtPriceCents !== undefined) {
        if (Number.isNaN(compareAtNorm)) errors.compareAtPriceCents = "compareAtPriceCents non valido";
        else if (compareAtNorm !== null && Number.isFinite(priceCents) && compareAtNorm < priceCents) {
            errors.compareAtPriceCents = "Il prezzo originale deve essere >= del prezzo finale";
        }
    }
    if (payload?.salePriceCents !== undefined) {
        if (Number.isNaN(salePriceNorm)) {
            errors.salePriceCents = "salePriceCents non valido";
        } else if (
            salePriceNorm !== null &&
            Number.isFinite(priceCents) &&
            salePriceNorm >= priceCents
        ) {
            errors.salePriceCents = "Il prezzo promo deve essere inferiore al prezzo di listino";
        }
    }

    if (saleEnabled && (salePriceNorm === undefined || salePriceNorm === null)) {
        errors.salePriceCents = "Inserisci un prezzo promo oppure disattiva la promozione";
    }

    if (!Number.isFinite(stockQty) || stockQty < 0) errors.stockQty = "stockQty non valido";
    if (!Number.isFinite(sortOrder) || sortOrder < 0) errors.sortOrder = "sortOrder non valido";
    if (!validateOptionalUrl(imageUrl)) {
        errors.imageUrl =
            "imageUrl deve essere un URL https di cdn.qbeautyshop.it con estensione .jpg, .jpeg, .png, .webp, .avif o .gif";
    }

    if (galleryNorm === null) {
        errors.galleryImageUrls = "galleryImageUrls deve essere un array di stringhe";
    } else if (galleryNorm !== undefined && galleryNorm.length > MAX_GALLERY_IMAGE_URLS) {
        errors.galleryImageUrls = `Massimo ${MAX_GALLERY_IMAGE_URLS} immagini in galleryImageUrls`;
    } else if (galleryNorm !== undefined && !validateHttpUrlArray(galleryNorm)) {
        errors.galleryImageUrls =
            "Ogni URL in galleryImageUrls deve essere https, su cdn.qbeautyshop.it, e con estensione .jpg, .jpeg, .png, .webp, .avif o .gif";
    }

    if (howToNorm === null) errors.howTo = "howTo deve essere un array di stringhe";
    if (ingredientsNorm === null) errors.ingredients = "ingredients deve essere un array di stringhe";

    if (badgeNorm === null) errors.badge = "badge non valido (deve essere un oggetto)";

    if (Object.keys(errors).length) {
        const err = new Error("Validation error");
        err.status = 400;
        err.errors = errors;
        throw err;
    }

    const existing = await Product.findOne({ productId }).lean();
    if (existing) {
        const err = new Error("Validation error");
        err.status = 400;
        err.errors = { productId: "productId già esistente" };
        throw err;
    }

    try {

        const product = await Product.create({
            productId,
            name,
            priceCents: Math.trunc(priceCents),
            ...(pivaPriceNorm !== undefined ? { pivaPriceCents: pivaPriceNorm } : {}),
            ...(compareAtNorm !== undefined ? { compareAtPriceCents: compareAtNorm } : {}),


            saleEnabled,
            ...(salePriceNorm !== undefined ? { salePriceCents: salePriceNorm } : {}),
            saleBlocksCustomerDiscounts,
            saleBlocksCoupons,

            stockQty: Math.trunc(stockQty),
            sortOrder: Math.trunc(sortOrder),

            imageUrl: imageUrl ?? null,
            galleryImageUrls: galleryNorm ?? [],
            shortDesc: shortDesc ?? null,
            description: description ?? null,
            howTo: howToNorm ?? [],
            ingredients: ingredientsNorm ?? [],

            ...(badgeNorm !== undefined ? { badge: badgeNorm } : {}),

            isActive,
        });

        return product.toObject();
    } catch (e) {
        if (e && e.code === 11000) {
            const err = new Error("Validation error");
            err.status = 400;
            err.errors = { productId: "productId già esistente" };
            throw err;
        }
        throw e;
    }
}

async function updateProduct(idOrProductId, payload) {
    const query = buildIdQuery(idOrProductId);
    if (!query) {
        const err = new Error("Product id required");
        err.status = 400;
        throw err;
    }

    if (payload?.productId !== undefined) {
        const err = new Error("Validation error");
        err.status = 400;
        err.errors = { productId: "productId non modificabile" };
        throw err;
    }

    const updates = {};
    const errors = {};

    if (payload?.name !== undefined) {
        const v = String(payload.name).trim();
        if (!v) errors.name = "name richiesto";
        else updates.name = v;
    }

    if (payload?.priceCents !== undefined) {
        if (payload.priceCents === null) errors.priceCents = "priceCents non valido";
        else {
            const v = Number(payload.priceCents);
            if (!Number.isFinite(v) || v < 0) errors.priceCents = "priceCents non valido";
            else updates.priceCents = Math.trunc(v);
        }
    }


    if (payload?.pivaPriceCents !== undefined) {
        const v = normalizeOptionalCents(payload.pivaPriceCents);

        if (Number.isNaN(v)) {
            errors.pivaPriceCents = "pivaPriceCents non valido";
        } else {
            updates.pivaPriceCents = v;
        }
    }


    if (payload?.compareAtPriceCents !== undefined) {
        const v = normalizeOptionalCents(payload.compareAtPriceCents);

        if (Number.isNaN(v)) {
            errors.compareAtPriceCents = "compareAtPriceCents non valido";
        } else {
            if (v !== null) {
                let finalPrice = updates.priceCents;

                if (finalPrice === undefined) {
                    const current = await Product.findOne(query).select({ priceCents: 1 }).lean();
                    if (!current) {
                        const err = new Error("Product not found");
                        err.status = 404;
                        throw err;
                    }
                    finalPrice = current.priceCents;
                }

                if (v < finalPrice) {
                    errors.compareAtPriceCents = "Il prezzo originale deve essere >= del prezzo finale";
                }
            }

            updates.compareAtPriceCents = v;
        }
    }

    if (payload?.saleEnabled !== undefined) {
        updates.saleEnabled = Boolean(payload.saleEnabled);
    }

    if (payload?.salePriceCents !== undefined) {
        const v = normalizeOptionalCents(payload.salePriceCents);

        if (Number.isNaN(v)) {
            errors.salePriceCents = "salePriceCents non valido";
        } else {
            if (v !== null) {
                let finalPrice = updates.priceCents;

                if (finalPrice === undefined) {
                    const current = await Product.findOne(query).select({ priceCents: 1 }).lean();
                    if (!current) {
                        const err = new Error("Product not found");
                        err.status = 404;
                        throw err;
                    }

                    finalPrice = current.priceCents;
                }

                if (v >= finalPrice) {
                    errors.salePriceCents = "Il prezzo promo deve essere inferiore al prezzo di listino";
                }
            }

            updates.salePriceCents = v;
        }
    }

    if (payload?.saleBlocksCustomerDiscounts !== undefined) {
        updates.saleBlocksCustomerDiscounts = Boolean(payload.saleBlocksCustomerDiscounts);
    }

    if (payload?.saleBlocksCoupons !== undefined) {
        updates.saleBlocksCoupons = Boolean(payload.saleBlocksCoupons);
    }

    if (payload?.stockQty !== undefined) {
        if (payload.stockQty === null) errors.stockQty = "stockQty non valido";
        else {
            const v = Number(payload.stockQty);
            if (!Number.isFinite(v) || v < 0) errors.stockQty = "stockQty non valido";
            else updates.stockQty = Math.trunc(v);
        }
    }

    if (payload?.sortOrder !== undefined) {
        if (payload.sortOrder === null || payload.sortOrder === "") {
            updates.sortOrder = 9999;
        } else {
            const v = Number(payload.sortOrder);
            if (!Number.isFinite(v) || v < 0) errors.sortOrder = "sortOrder non valido";
            else updates.sortOrder = Math.trunc(v);
        }
    }

    if (payload?.isActive !== undefined) {
        updates.isActive = Boolean(payload.isActive);
    }

    if (payload?.imageUrl !== undefined) {
        const v = normalizeMediaUrl(payload.imageUrl);
        if (!validateOptionalUrl(v)) {
            errors.imageUrl =
                "imageUrl deve essere un URL https di cdn.qbeautyshop.it con estensione .jpg, .jpeg, .png, .webp, .avif o .gif";
        } else {
            updates.imageUrl = v;
        }
    }

    if (payload?.galleryImageUrls !== undefined) {
        const v = normalizeMediaUrlArray(payload.galleryImageUrls);
        if (v === null) {
            errors.galleryImageUrls = "galleryImageUrls deve essere un array di stringhe";
        } else if (v.length > MAX_GALLERY_IMAGE_URLS) {
            errors.galleryImageUrls = `Massimo ${MAX_GALLERY_IMAGE_URLS} immagini in galleryImageUrls`;
        } else if (!validateHttpUrlArray(v)) {
            errors.galleryImageUrls =
                "Ogni URL in galleryImageUrls deve essere https, su cdn.qbeautyshop.it, e con estensione .jpg, .jpeg, .png, .webp, .avif o .gif";
        } else {
            updates.galleryImageUrls = v;
        }
    }

    if (payload?.shortDesc !== undefined) {
        updates.shortDesc = normalizeOptionalString(payload.shortDesc);
    }

    if (payload?.description !== undefined) {
        updates.description = normalizeOptionalString(payload.description);
    }

    if (payload?.howTo !== undefined) {
        const v = normalizeStringArray(payload.howTo);
        if (v === null) errors.howTo = "howTo deve essere un array di stringhe";
        else updates.howTo = v;
    }

    if (payload?.ingredients !== undefined) {
        const v = normalizeStringArray(payload.ingredients);
        if (v === null) errors.ingredients = "ingredients deve essere un array di stringhe";
        else updates.ingredients = v;
    }

    if (payload?.badge !== undefined) {
        const b = payload.badge;

        if (b === null) {
            updates.badge = badgeReset();
        } else if (!isPlainObject(b)) {
            errors.badge = "badge non valido (deve essere un oggetto)";
        } else {
            if (b.enabled !== undefined) {
                updates["badge.enabled"] = Boolean(b.enabled);
            }
            if (b.privateText !== undefined) {
                updates["badge.privateText"] = normalizeOptionalString(b.privateText);
            }
            if (b.pivaText !== undefined) {
                updates["badge.pivaText"] = normalizeOptionalString(b.pivaText);
            }
            if (b.bgColor !== undefined) {
                updates["badge.bgColor"] = normalizeOptionalString(b.bgColor);
            }
            if (b.textColor !== undefined) {
                updates["badge.textColor"] = normalizeOptionalString(b.textColor);
            }
        }
    }

    if (
        updates.saleEnabled !== undefined ||
        updates.salePriceCents !== undefined ||
        updates.priceCents !== undefined
    ) {
        const current = await Product.findOne(query)
            .select({ priceCents: 1, saleEnabled: 1, salePriceCents: 1 })
            .lean();

        if (!current) {
            const err = new Error("Product not found");
            err.status = 404;
            throw err;
        }

        const finalPrice =
            updates.priceCents !== undefined
                ? updates.priceCents
                : Number(current.priceCents);

        const finalSaleEnabled =
            updates.saleEnabled !== undefined
                ? updates.saleEnabled
                : Boolean(current.saleEnabled);

        const finalSalePrice =
            updates.salePriceCents !== undefined
                ? updates.salePriceCents
                : current.salePriceCents ?? null;

        if (finalSaleEnabled && finalSalePrice === null) {
            errors.salePriceCents = "Inserisci un prezzo promo oppure disattiva la promozione";
        }

        if (
            finalSaleEnabled &&
            finalSalePrice !== null &&
            Number.isFinite(Number(finalSalePrice)) &&
            Number.isFinite(Number(finalPrice)) &&
            Number(finalSalePrice) >= Number(finalPrice)
        ) {
            errors.salePriceCents = "Il prezzo promo deve essere inferiore al prezzo di listino";
        }
    }

    if (Object.keys(errors).length) {
        const err = new Error("Validation error");
        err.status = 400;
        err.errors = errors;
        throw err;
    }

    const product = await Product.findOneAndUpdate(
        query,
        { $set: updates },
        { new: true }
    ).lean();

    if (!product) {
        const err = new Error("Product not found");
        err.status = 404;
        throw err;
    }

    return product;
}

async function deleteProduct(idOrProductId) {
    const query = buildIdQuery(idOrProductId);
    if (!query) {
        const err = new Error("Product id required");
        err.status = 400;
        throw err;
    }

    const product = await Product.findOne(query);
    if (!product) {
        const err = new Error("Product not found");
        err.status = 404;
        throw err;
    }

    product.isActive = false;
    await product.save();
}

async function hardDeleteProduct(idOrProductId) {
    const query = buildIdQuery(idOrProductId);
    if (!query) {
        const err = new Error("Product id required");
        err.status = 400;
        throw err;
    }

    const result = await Product.deleteOne(query);
    if (!result.deletedCount) {
        const err = new Error("Product not found");
        err.status = 404;
        throw err;
    }

    return { ok: true };
}

module.exports = {
    listActiveProducts,
    getProductsByIds,

    getActiveProductById,

    adminListProducts,
    adminGetProductById,
    createProduct,
    updateProduct,
    deleteProduct,
    hardDeleteProduct,
};
