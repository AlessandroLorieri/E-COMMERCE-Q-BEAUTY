const Order = require("./orders.schema");
const User = require("../authorization/authorization.schema");
const { getProductsByIds } = require("../products/products.services");
const { normalizeShippingAddress } = require("../utils/normalizers/address.normalizer");
const Address = require("../addresses/addresses.schema");
const OrderCounter = require("../models/orderCounter.model");
const mongoose = require("mongoose");
const Product = require("../products/products.schema");
const Coupon = require("../coupons/coupons.schema");
const Partner = require("../partners/partners.schema");
const ShopSettings = require("../models/shopSettings.model");
const {
    sendShipmentEmail,
    sendOrderPaymentConfirmedEmail,
    sendBankTransferReminderEmail,
} = require("../utils/mailer");
const { findActiveCouponByCode } = require("../coupons/coupons.services");

const BULK_DISCOUNT_MIN_PIECES = 30;
const BULK_DISCOUNT_RATE = 0.25;

const PARTNER_DISCOUNT_MIN_PIECES = 30;
const PARTNER_DISCOUNT_RATE = 0.30;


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


const ALLOWED_COUNTRY = "IT";

function normalizeCountry(v) {
    const raw = String(v || "").trim().toUpperCase();

    if (!raw) return ALLOWED_COUNTRY;
    if (raw === "ITALIA" || raw === "ITALY") return ALLOWED_COUNTRY;

    return raw;
}

function ensureItalyOnly(countryRaw) {
    const country = normalizeCountry(countryRaw);

    if (country !== ALLOWED_COUNTRY) {
        const err = new Error("Spediamo solo in Italia");
        err.status = 400;
        throw err;
    }

    return country;
}

function normProductId(v) {
    return String(v ?? "").trim().toLowerCase();
}

const SET_ID_NORM = normProductId(SET_PRODUCT_ID);


const BUNDLE_COMPONENTS_BY_ID = new Map([
    [SET_ID_NORM, SET_COMPONENT_IDS],
    [normProductId(KIT_PRODUCT_ID), KIT_COMPONENT_IDS],
]);

function getBundleComponentIds(productId) {
    return BUNDLE_COMPONENTS_BY_ID.get(normProductId(productId)) || null;
}


function buildStockMovements(items = []) {
    const map = new Map();

    function add(productId, qty) {
        const key = String(productId || "").trim();
        const quantity = Math.max(0, Math.trunc(Number(qty) || 0));
        if (!key || quantity <= 0) return;
        map.set(key, (map.get(key) || 0) + quantity);
    }

    for (const it of items || []) {
        const qty = Math.max(0, Math.trunc(Number(it?.qty) || 0));
        const slug = String(it?.productSlug || it?.productId || "").trim();

        if (!slug || qty <= 0) continue;


        const componentIds = getBundleComponentIds(slug);

        if (componentIds) {
            for (const componentId of componentIds) {
                add(componentId, qty);
            }
            continue;
        }

        add(slug, qty);

    }

    return Array.from(map.entries()).map(([productId, qty]) => ({ productId, qty }));
}

function normalizeTaxCode(v) {
    return String(v || "").trim().replace(/\s+/g, "").toUpperCase();
}

function normalizeVatNumber(v) {
    return String(v || "").replace(/[^\d]/g, "");
}

function normalizeCouponCode(v) {
    return String(v || "").trim().toUpperCase();
}

function normalizePartnerCouponCode(v) {
    return String(v || "").trim().toUpperCase().replace(/\s+/g, "");
}

function normalizeIncomingPaymentMethod(v) {
    const raw = String(v || "").trim().toLowerCase();

    if (raw === "bonifico") return "bank_transfer";
    if (raw === "bank_transfer") return "bank_transfer";
    if (raw === "stripe") return "stripe";

    return "";
}

function isBankTransferOrder(order) {
    const paymentMethodType = String(order?.paymentMethodType || "").trim().toLowerCase();
    const paymentProvider = String(order?.paymentProvider || "").trim().toLowerCase();
    const paymentMethodLabel = String(order?.paymentMethodLabel || "").trim().toLowerCase();
    const legacyPaymentMethod = String(order?.paymentMethod || "").trim().toLowerCase();

    return (
        paymentMethodType === "bank_transfer" ||
        paymentProvider === "bank_transfer" ||
        paymentMethodLabel === "bonifico" ||
        legacyPaymentMethod === "bank_transfer" ||
        legacyPaymentMethod === "bonifico"
    );
}

async function reserveCouponUsage(codeRaw) {
    const code = normalizeCouponCode(codeRaw);
    if (!code) return null;

    const now = new Date();

    const coupon = await Coupon.findOneAndUpdate(
        {
            code,
            isActive: true,
            $and: [
                { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
                { $or: [{ endsAt: null }, { endsAt: { $gte: now } }] },
                {
                    $or: [
                        { maxUses: null },
                        { $expr: { $lt: ["$usedCount", "$maxUses"] } },
                    ],
                },
            ],
        },
        { $inc: { usedCount: 1 } },
        { new: true }
    );

    if (!coupon) {
        const err = new Error("Validation error");
        err.status = 400;
        err.errors = { couponCode: "Coupon non valido, scaduto o esaurito" };
        throw err;
    }

    return coupon;
}

async function markPersonalCouponAsUsed(couponDoc, orderId, userId) {
    if (!couponDoc?._id) return;

    const isPersonalCoupon = !!couponDoc.ownerUser || !!couponDoc.isRewardCoupon;
    if (!isPersonalCoupon) return;

    const update = {
        $set: {
            usedAt: new Date(),
            usedByOrder: orderId,
            usedByUser: userId,
        },
    };

    if (couponDoc.isRewardCoupon) {
        update.$set.isActive = false;
    }

    await Coupon.updateOne({ _id: couponDoc._id }, update);
}

async function releaseCouponReservation(codeRaw, orderId = null) {
    const code = normalizeCouponCode(codeRaw);
    if (!code) return;

    const coupon = await Coupon.findOne({ code });
    if (!coupon) return;

    if (Number(coupon.usedCount || 0) > 0) {
        await Coupon.updateOne(
            { _id: coupon._id, usedCount: { $gt: 0 } },
            { $inc: { usedCount: -1 } }
        );
    }

    const isPersonalCoupon = !!coupon.ownerUser || !!coupon.isRewardCoupon;
    const sameOrder =
        orderId &&
        coupon.usedByOrder &&
        String(coupon.usedByOrder) === String(orderId);

    if (isPersonalCoupon && sameOrder) {
        const update = {
            $unset: {
                usedAt: "",
                usedByOrder: "",
                usedByUser: "",
            },
        };

        if (coupon.isRewardCoupon) {
            update.$set = { isActive: true };
        }

        await Coupon.updateOne({ _id: coupon._id }, update);
    }
}

function pickFirst(...vals) {
    for (const v of vals) {
        const s = String(v || "").trim();
        if (s) return s;
    }
    return "";
}

async function findActivePartnerByCouponCode(codeRaw) {
    const code = normalizePartnerCouponCode(codeRaw);
    if (!code) return null;

    return Partner.findOne({
        partnerCouponEnabled: true,
        partnerCouponCode: code,
    })
        .select("_id name slug partnerCouponCode partnerCouponEnabled associationStartedAt associationExpiresAt")
        .lean();
}

function addOneYear(dateRaw) {
    const date = dateRaw ? new Date(dateRaw) : new Date();
    const next = new Date(date);
    next.setFullYear(next.getFullYear() + 1);
    return next;
}

function isPartnerAssociationActive(expiresAtRaw) {
    if (!expiresAtRaw) return false;

    const expiresAt = new Date(expiresAtRaw);

    return (
        !Number.isNaN(expiresAt.getTime()) &&
        expiresAt >= new Date()
    );
}

async function activatePartnerAssociationFromOrder(order) {
    if (!order?._id) return null;

    const discountType = String(order.discountType || "").trim();
    const partnerRef = order.partnerRef;
    const partnerActivationEligible = !!order.partnerActivationEligible;

    if (discountType !== "partner30" || !partnerRef || !partnerActivationEligible) {
        return null;
    }

    const paidAt = new Date();
    const nextExpiresAt = addOneYear(paidAt);

    const partner = await Partner.findById(partnerRef)
        .select("associationStartedAt associationExpiresAt")
        .lean();

    if (!partner) return null;

    const currentExpiresAt = partner.associationExpiresAt
        ? new Date(partner.associationExpiresAt)
        : null;

    const shouldExtend =
        !currentExpiresAt ||
        Number.isNaN(currentExpiresAt.getTime()) ||
        currentExpiresAt < nextExpiresAt;

    return Partner.findByIdAndUpdate(
        partnerRef,
        {
            $set: {
                associationStartedAt: shouldExtend
                    ? paidAt
                    : partner.associationStartedAt || paidAt,

                associationExpiresAt: shouldExtend
                    ? nextExpiresAt
                    : currentExpiresAt,

                associationLastOrderRef: order._id,
                associationLastOrderPublicId: String(order.publicId || ""),
                associationLastOrderAt: paidAt,
            },
        },
        { new: true }
    ).lean();
}

async function getShopSettings() {
    let settings = await ShopSettings.findOne({ key: "main" }).lean();

    if (!settings) {
        const created = await ShopSettings.create({
            key: "main",
            shippingCents: 700,
            freeShippingThresholdCents: 12000,
        });

        settings = created.toObject();
    }

    const shippingCents = Number.isFinite(Number(settings?.shippingCents))
        ? Math.max(0, Math.trunc(Number(settings.shippingCents)))
        : 700;

    const freeShippingThresholdCents = Number.isFinite(Number(settings?.freeShippingThresholdCents))
        ? Math.max(0, Math.trunc(Number(settings.freeShippingThresholdCents)))
        : 12000;

    return {
        shippingCents,
        freeShippingThresholdCents,
    };
}

async function userHasCompletedOrders(userId) {
    const uid = String(userId || "").trim();
    if (!uid) return false;

    const VALID_STATUSES = ["draft", "pending_payment", "paid", "processing", "shipped", "completed", "refunded"];

    const isObjectId = mongoose.Types.ObjectId.isValid(uid);
    const userFilter = isObjectId
        ? { $in: [new mongoose.Types.ObjectId(uid), uid] }
        : uid;

    const exists = await Order.exists({
        user: userFilter,
        status: { $in: VALID_STATUSES },
    });

    return !!exists;
}

function normalizeItems(items) {
    if (!Array.isArray(items) || items.length === 0) {
        const err = new Error("Cart is empty or invalid");
        err.status = 400;
        throw err;
    }

    const map = new Map();

    for (const it of items) {
        const productId = String(it?.productId || it?.id || "").trim();

        let qty = Number(it?.qty);
        if (!Number.isFinite(qty)) qty = 1;

        qty = Math.floor(qty);
        if (qty < 1 || qty > 999) {
            const err = new Error("Qty non valida");
            err.status = 400;
            throw err;
        }

        if (!productId) {
            const err = new Error("Missing productId");
            err.status = 400;
            throw err;
        }

        map.set(productId, (map.get(productId) || 0) + qty);
    }

    return Array.from(map.entries()).map(([productId, qty]) => ({ productId, qty }));
}

async function computeQuote(userId, itemsRaw, couponCodeRaw, partnerCouponCodeRaw) {
    const user = await User.findById(userId);
    if (!user) {
        const err = new Error("User not found");
        err.status = 404;
        throw err;
    }

    const items = normalizeItems(itemsRaw);
    const ids = items.map((i) => String(i.productId));

    const products = await getProductsByIds(ids);


    const requiredBundleComponents = [
        ...new Set(
            products.flatMap(
                (p) => getBundleComponentIds(p?.productId) || []
            )
        ),
    ];

    const bundleComponentProducts = requiredBundleComponents.length
        ? await Product.find({
            isActive: true,
            productId: { $in: requiredBundleComponents },
        }).lean()
        : [];

    const map = new Map();
    for (const p of [...products, ...bundleComponentProducts]) {

        if (p?._id) map.set(String(p._id), p);
        if (p?.productId) {
            map.set(String(p.productId), p);
            map.set(normProductId(p.productId), p);
        }
    }

    const missing = ids.filter((id) => !map.has(String(id)) && !map.has(normProductId(id)));
    if (missing.length) {
        const err = new Error(`Unknown or inactive products: ${missing.join(", ")}`);
        err.status = 400;
        throw err;
    }


    for (const product of products) {
        const componentIds = getBundleComponentIds(product?.productId);

        if (!componentIds) continue;

        const missingComponents = componentIds.filter(
            (id) => !map.has(normProductId(id))
        );

        if (missingComponents.length) {
            const err = new Error("Stock insufficiente");
            err.status = 409;
            err.errors = {
                stock: {
                    [product.productId]: "Kit non disponibile",
                },
            };
            throw err;
        }
    }


    const resolvedItems = items.map((i) => {
        const p = map.get(i.productId) || map.get(normProductId(i.productId));


        const slug = p.productId ? String(p.productId) : null;
        const isBundle = Boolean(getBundleComponentIds(slug));

        const originalUnitPriceCents = Number(p.priceCents);

        if (!Number.isFinite(originalUnitPriceCents) || originalUnitPriceCents < 0) {
            const err = new Error("Prezzo prodotto non valido");
            err.status = 500;
            throw err;
        }

        let baseUnitPriceCents = originalUnitPriceCents;

        if (isBundle && user.customerType === "piva") {
            const pivaPrice = p.pivaPriceCents == null
                ? NaN
                : Number(p.pivaPriceCents);

            if (!Number.isInteger(pivaPrice) || pivaPrice < 0) {
                const err = new Error(`Prezzo P.IVA non configurato per ${p.name}`);
                err.status = 409;
                throw err;
            }

            baseUnitPriceCents = pivaPrice;
        }

        const compareAtPrice = p.compareAtPriceCents == null
            ? NaN
            : Number(p.compareAtPriceCents);

        const bundleFullPriceCents =
            isBundle &&
                Number.isInteger(compareAtPrice) &&
                compareAtPrice >= originalUnitPriceCents
                ? compareAtPrice
                : originalUnitPriceCents;

        const salePriceCents = p.salePriceCents == null
            ? NaN
            : Number(p.salePriceCents);

        const saleCanApply =
            Boolean(p.saleEnabled) &&
            Number.isInteger(salePriceCents) &&
            salePriceCents >= 0 &&
            (
                isBundle
                    ? salePriceCents <= baseUnitPriceCents
                    : salePriceCents < baseUnitPriceCents
            );


        let unitPriceCents = saleCanApply
            ? Math.trunc(salePriceCents)
            : Math.trunc(baseUnitPriceCents);

        const lineTotalCents = unitPriceCents * i.qty;

        return {
            productId: i.productId,
            productRef: String(p._id),
            productSlug: p.productId ? String(p.productId) : null,
            name: p.name,
            qty: i.qty,


            originalUnitPriceCents: Math.trunc(originalUnitPriceCents),
            baseUnitPriceCents: Math.trunc(baseUnitPriceCents),
            ...(isBundle ? {
                bundleFullPriceCents: Math.trunc(bundleFullPriceCents)
            } : {}),


            saleApplied: saleCanApply,
            salePriceCents: saleCanApply ? Math.trunc(salePriceCents) : null,
            saleBlocksCustomerDiscounts: p.saleBlocksCustomerDiscounts !== false,
            saleBlocksCoupons: p.saleBlocksCoupons !== false,

            unitPriceCents,
            lineTotalCents,
            couponDiscountCents: 0,
        };
    });

    for (const it of resolvedItems) {
        it.couponDiscountCents = 0;
    }

    const stockMovements = buildStockMovements(resolvedItems);

    for (const movement of stockMovements) {
        const product = map.get(normProductId(movement.productId));
        const stockQty = Math.max(0, Number(product?.stockQty || 0));

        if (movement.qty > stockQty) {
            const err = new Error("Stock insufficiente");
            err.status = 409;
            err.errors = {
                stock: {
                    [movement.productId]: `Disponibili: ${stockQty}`,
                },
            };
            throw err;
        }
    }


    const bulkPiecesCount = resolvedItems.reduce((sum, it) => {
        const qty = Number(it.qty || 0);
        const bundleComponents = getBundleComponentIds(it.productSlug);

        return sum + qty * (bundleComponents?.length || 1);
    }, 0);


    const bulkDiscountActive = bulkPiecesCount >= BULK_DISCOUNT_MIN_PIECES;

    const partnerCouponCode = normalizePartnerCouponCode(partnerCouponCodeRaw);
    let partnerDiscountActive = false;
    let partnerCouponCodeApplied = null;
    let partnerRef = null;
    let partnerName = null;
    let partnerAssociationActive = false;
    let partnerActivationEligible = false;

    if (partnerCouponCode) {
        const partner = await findActivePartnerByCouponCode(partnerCouponCode);

        if (!partner) {
            const err = new Error("Validation error");
            err.status = 400;
            err.errors = { partnerCouponCode: "Codice partner non valido" };
            throw err;
        }

        partnerAssociationActive = isPartnerAssociationActive(partner.associationExpiresAt);

        if (!partnerAssociationActive && bulkPiecesCount < PARTNER_DISCOUNT_MIN_PIECES) {
            const err = new Error("Validation error");
            err.status = 400;
            err.errors = {
                partnerCouponCode: `Il codice partner -30% richiede almeno ${PARTNER_DISCOUNT_MIN_PIECES} pezzi per attivare o rinnovare la collaborazione`,
            };
            throw err;
        }

        partnerDiscountActive = true;
        partnerCouponCodeApplied = partner.partnerCouponCode;
        partnerRef = partner._id;
        partnerName = partner.name || "";

        partnerActivationEligible =
            !partnerAssociationActive &&
            bulkPiecesCount >= PARTNER_DISCOUNT_MIN_PIECES;
    }


    const shouldUseFullBundlePriceForGlobalDiscount =
        bulkDiscountActive || partnerDiscountActive;

    if (shouldUseFullBundlePriceForGlobalDiscount) {
        for (const it of resolvedItems) {
            const isBundleLine = Boolean(
                getBundleComponentIds(it.productSlug)
            );

            if (partnerDiscountActive || bulkDiscountActive) {
                const originalUnitPrice = isBundleLine
                    ? Number(it.bundleFullPriceCents)
                    : Number(it.originalUnitPriceCents);

                it.unitPriceCents = Math.trunc(originalUnitPrice);
                it.lineTotalCents =
                    it.unitPriceCents * (Number(it.qty) || 1);

                it.saleApplied = false;
                it.salePriceCents = null;

                continue;
            }

            if (isBundleLine) {
                it.unitPriceCents = Number(it.bundleFullPriceCents);
                it.lineTotalCents =
                    it.unitPriceCents * (Number(it.qty) || 1);

                it.saleApplied = false;
                it.salePriceCents = null;
            }
        }
    }


    const subtotalCents = resolvedItems.reduce((sum, it) => {
        return sum + (Number(it.lineTotalCents) || 0);
    }, 0);


    const discountBaseCents = resolvedItems.reduce((sum, it) => {
        const isBundleLine = Boolean(
            getBundleComponentIds(it.productSlug)
        );

        if (
            !partnerDiscountActive &&
            it.saleApplied &&
            it.saleBlocksCustomerDiscounts
        ) {
            return sum;
        }

        if (!shouldUseFullBundlePriceForGlobalDiscount && isBundleLine) {
            return sum;
        }

        return sum + (Number(it.lineTotalCents) || 0);
    }, 0);


    let discountRate = 0;
    let globalLabel = null;
    let discountType = "none";

    if (partnerDiscountActive) {
        discountRate = PARTNER_DISCOUNT_RATE;
        globalLabel = "Sconto partner -30%";
        discountType = "partner30";
    } else if (bulkDiscountActive) {
        discountRate = BULK_DISCOUNT_RATE;
        globalLabel = "Sconto quantità -25%";
        discountType = "bulk25";
    } else if (user.customerType === "piva") {
        discountRate = 0.15;
        globalLabel = "Sconto P.IVA -15%";
        discountType = "piva15";
    } else if (user.customerType === "private") {
        const hasOrders = await userHasCompletedOrders(userId);
        if (!hasOrders) {
            discountRate = 0.10;
            globalLabel = "Primo acquisto -10%";
            discountType = "first10";
        }
    }

    let globalDiscountCents = Math.round(discountBaseCents * discountRate);
    if (!globalDiscountCents) {
        globalLabel = null;
        discountType = "none";
        globalDiscountCents = 0;
    }


    const discountableIdx = [];

    for (let i = 0; i < resolvedItems.length; i++) {
        const it = resolvedItems[i];
        const isBundleLine = Boolean(
            getBundleComponentIds(it.productSlug)
        );

        if (
            !partnerDiscountActive &&
            it.saleApplied &&
            it.saleBlocksCustomerDiscounts
        ) {
            continue;
        }

        if (shouldUseFullBundlePriceForGlobalDiscount) {
            discountableIdx.push(i);
            continue;
        }

        if (isBundleLine) continue;

        discountableIdx.push(i);
    }


    const alloc = new Array(resolvedItems.length).fill(0);

    if (globalDiscountCents > 0 && discountRate > 0 && discountableIdx.length) {
        const rows = discountableIdx.map((i) => {
            const line = Number(resolvedItems[i].lineTotalCents) || 0;
            const raw = line * discountRate;
            const flo = Math.floor(raw);
            const frac = raw - flo;
            return { i, flo, frac };
        });

        const sumFloor = rows.reduce((s, r) => s + r.flo, 0);
        let remaining = globalDiscountCents - sumFloor;

        rows.sort((a, b) => b.frac - a.frac);

        for (const r of rows) {
            let v = r.flo;
            if (remaining > 0) {
                v += 1;
                remaining -= 1;
            }
            const maxLine = Number(resolvedItems[r.i].lineTotalCents) || 0;
            alloc[r.i] = Math.min(v, maxLine);
        }
    }

    let couponCodeApplied = null;
    let couponDiscountCents = 0;

    const couponEnabled = !bulkDiscountActive && !partnerDiscountActive;

    const couponDisabledReason = partnerDiscountActive
        ? "Codice partner applicato. I coupon promozionali non sono cumulabili."
        : bulkDiscountActive
            ? "Con 30 o più pezzi si applica automaticamente lo sconto quantità -25%. I coupon promozionali non sono cumulabili."
            : null;

    if (couponEnabled && typeof couponCodeRaw === "string" && couponCodeRaw.trim()) {
        const code = couponCodeRaw.trim().toUpperCase();
        const coupon = await findActiveCouponByCode(code);

        if (!coupon) {
            const err = new Error("Validation error");
            err.status = 400;
            err.errors = { couponCode: "Coupon non valido o scaduto" };
            throw err;
        }

        const couponOwnerUserId = coupon?.ownerUser ? String(coupon.ownerUser) : "";
        const currentUserId = String(userId || "").trim();
        const isPersonalCoupon = !!couponOwnerUserId || !!coupon?.isRewardCoupon;

        if (isPersonalCoupon) {
            if (!couponOwnerUserId) {
                const err = new Error("Coupon configurato male");
                err.status = 500;
                throw err;
            }

            if (couponOwnerUserId !== currentUserId) {
                const err = new Error("Validation error");
                err.status = 400;
                err.errors = { couponCode: "Coupon non valido per questo account" };
                throw err;
            }

            if (coupon.usedAt || coupon.usedByOrder || coupon.usedByUser) {
                const err = new Error("Validation error");
                err.status = 400;
                err.errors = { couponCode: "Coupon già utilizzato" };
                throw err;
            }
        } else {
            const alreadyUsed = await Order.exists({
                user: userId,
                couponCodeApplied: code,
                status: { $nin: ["cancelled", "refunded"] },
            });

            if (alreadyUsed) {
                const err = new Error("Validation error");
                err.status = 400;
                err.errors = { couponCode: "Coupon già utilizzato" };
                throw err;
            }
        }

        const ruleMap = new Map();
        for (const r of coupon.rules || []) {
            const slug = r?.productId != null ? normProductId(r.productId) : "";
            if (slug) ruleMap.set(slug, r);
        }

        const couponBlocksAutomaticDiscount =
            (discountType === "first10" &&
                coupon.combinableWithFirstPurchaseDiscount === false) ||
            (discountType === "piva15" &&
                coupon.combinableWithPivaDiscount === false);

        for (let i = 0; i < resolvedItems.length; i++) {
            const it = resolvedItems[i];
            const isSetLine = normProductId(it.productSlug || "") === SET_ID_NORM;
            if (isSetLine && !ruleMap.has(SET_ID_NORM)) {
                continue;
            }

            const rule = ruleMap.get(normProductId(it.productSlug || ""));
            if (!rule) continue;

            if (it.saleApplied && it.saleBlocksCoupons) {
                continue;
            }

            const type = String(rule.type || "").trim();
            const value = Number(rule.value);

            const replacesAutomaticDiscount =
                couponBlocksAutomaticDiscount &&
                (Number(alloc[i]) || 0) > 0;

            const lineBeforeCoupon = Math.max(
                0,
                (Number(it.lineTotalCents) || 0) -
                (replacesAutomaticDiscount ? 0 : (Number(alloc[i]) || 0))
            );

            let lineDiscount = 0;

            if (type === "percent") {
                if (!Number.isFinite(value) || value <= 0 || value > 100) {
                    const err = new Error("Coupon configurato male");
                    err.status = 500;
                    throw err;
                }
                lineDiscount = Math.round(lineBeforeCoupon * (value / 100));
            } else if (type === "fixed") {
                if (!Number.isFinite(value) || value <= 0) {
                    const err = new Error("Coupon configurato male");
                    err.status = 500;
                    throw err;
                }
                lineDiscount = Math.round(value) * (Number(it.qty) || 1);
            } else {
                const err = new Error("Coupon configurato male");
                err.status = 500;
                throw err;
            }

            if (lineDiscount > lineBeforeCoupon) lineDiscount = lineBeforeCoupon;

            if (replacesAutomaticDiscount && lineDiscount > 0) {
                globalDiscountCents = Math.max(
                    0,
                    globalDiscountCents - (Number(alloc[i]) || 0)
                );
                alloc[i] = 0;
            }

            it.couponDiscountCents = lineDiscount;
            couponDiscountCents += lineDiscount;
        }

        if (!couponDiscountCents) {
            const err = new Error("Validation error");
            err.status = 400;
            err.errors = { couponCode: "Coupon non applicabile ai prodotti nel carrello" };
            throw err;
        }

        couponCodeApplied = code;
    }

    if (globalDiscountCents === 0) {
        globalLabel = null;
        discountType = "none";
    }

    const discountCents = globalDiscountCents + couponDiscountCents;

    let discountLabel = null;
    if (discountCents > 0) {
        const parts = [];
        if (globalDiscountCents && globalLabel) parts.push(globalLabel);
        if (couponCodeApplied) parts.push(`Coupon ${couponCodeApplied}`);
        discountLabel = parts.length ? parts.join(" + ") : null;
    }

    const discountedTotalCents = Math.max(0, subtotalCents - discountCents);

    const {
        shippingCents: standardShippingCents,
        freeShippingThresholdCents,
    } = await getShopSettings();

    const shippingCents = discountedTotalCents >= freeShippingThresholdCents ? 0 : standardShippingCents;

    const totalCents = discountedTotalCents + shippingCents;

    return {
        items: resolvedItems,
        subtotalCents,
        discountCents,
        discountLabel,
        shippingCents,
        freeShippingThresholdCents,
        totalCents,
        discountType,
        couponCodeApplied,
        partnerDiscountActive,
        partnerCouponCodeApplied,
        partnerRef,
        partnerName,
        partnerAssociationActive,
        partnerActivationEligible,
        bulkDiscountActive,
        bulkPiecesCount,
        couponEnabled,
        couponDisabledReason,
        discountBreakdown: {
            couponDiscountCents,
            globalDiscountCents: Number(globalDiscountCents) || 0,
        },
    };
}


async function createOrder(userId, itemsRaw, shippingAddress, shippingAddressId, billingAddressRaw, couponCode, taxCodeRaw, paymentMethodRaw, noteRaw, partnerCouponCodeRaw) {
    const quote = await computeQuote(userId, itemsRaw, couponCode, partnerCouponCodeRaw);

    const note = String(noteRaw || "").trim();

    const normalizedPaymentMethod = normalizeIncomingPaymentMethod(paymentMethodRaw);

    const user = await User.findById(userId)
        .select("email firstName lastName phone customerType companyName vatNumber taxCode sdiCode pec billingAddressRef")
        .lean();

    if (!user) {
        const err = new Error("User not found");
        err.status = 404;
        throw err;
    }

    if (shippingAddressId) {
        // ok: gli indirizzi salvati li blocchiamo già in addresses.services.js
    } else if (shippingAddress) {
        ensureItalyOnly(shippingAddress?.country);
    }

    if (
        billingAddressRaw &&
        typeof billingAddressRaw === "object" &&
        !Array.isArray(billingAddressRaw)
    ) {
        ensureItalyOnly(billingAddressRaw?.country);
    }

    const incomingTaxCode =
        normalizeTaxCode(
            taxCodeRaw ||
            billingAddressRaw?.taxCode ||
            billingAddressRaw?.codiceFiscale ||
            billingAddressRaw?.fiscalCode ||
            shippingAddress?.taxCode ||
            shippingAddress?.codiceFiscale ||
            shippingAddress?.fiscalCode
        ) || null;

    const hasExplicitBillingAddress =
        !!billingAddressRaw &&
        typeof billingAddressRaw === "object" &&
        !Array.isArray(billingAddressRaw);

    const shouldKeepShippingTaxCode =
        user?.customerType === "piva" || !hasExplicitBillingAddress;

    let normalizedAddress = null;
    let shippingAddressRef = null;

    if (shippingAddressId) {
        const addr = await Address.findOne({ _id: shippingAddressId, user: userId }).lean();
        if (!addr) {
            const err = new Error("Address not found");
            err.status = 404;
            throw err;
        }

        const addrTaxCode =
            normalizeTaxCode(addr?.taxCode || addr?.codiceFiscale || addr?.fiscalCode) || null;

        const finalTaxCode = shouldKeepShippingTaxCode
            ? (incomingTaxCode || addrTaxCode || null)
            : null;

        shippingAddressRef = addr._id;
        normalizedAddress = normalizeShippingAddress({
            name: addr.name,
            surname: addr.surname,
            email: addr.email,
            phone: addr.phone,
            taxCode: finalTaxCode || "",
            address: addr.address,
            streetNumber: addr.streetNumber,
            city: addr.city,
            province: addr.province,
            cap: addr.cap,
        });

        normalizedAddress.phone = normalizedAddress.phone || addr.phone || "";
        normalizedAddress.streetNumber = normalizedAddress.streetNumber || addr.streetNumber || "";
        if (shouldKeepShippingTaxCode && finalTaxCode) {
            normalizedAddress.taxCode = finalTaxCode;
        }

        if (shouldKeepShippingTaxCode && incomingTaxCode && !addrTaxCode) {
            await Address.updateOne(
                { _id: addr._id, user: userId },
                { $set: { taxCode: incomingTaxCode, updatedAt: new Date() } }
            );
        }
    } else if (shippingAddress) {
        normalizedAddress = normalizeShippingAddress(shippingAddress);
        normalizedAddress.phone = normalizedAddress.phone || shippingAddress.phone || "";
        normalizedAddress.streetNumber = normalizedAddress.streetNumber || shippingAddress.streetNumber || "";
        if (shouldKeepShippingTaxCode && incomingTaxCode) {
            normalizedAddress.taxCode = incomingTaxCode;
        }
    }

    if (!normalizedAddress) {
        const err = new Error("Missing shippingAddress or shippingAddressId");
        err.status = 400;
        throw err;
    }

    const shippingName = String(normalizedAddress?.name || "").trim();
    const shippingSurname = String(normalizedAddress?.surname || "").trim();
    const shippingPhone = String(normalizedAddress?.phone || "").trim();
    const shippingStreet = String(normalizedAddress?.address || "").trim();
    const shippingStreetNumber = String(normalizedAddress?.streetNumber || "").trim();
    const shippingCity = String(
        normalizedAddress?.city || ""
    ).trim();

    const shippingProvince = String(
        normalizedAddress?.province || ""
    )
        .trim()
        .toUpperCase();

    const shippingCap = String(
        normalizedAddress?.cap || ""
    ).trim();

    const shippingErrors = {};

    if (!shippingName) shippingErrors.name = "Nome richiesto";
    if (!shippingSurname) shippingErrors.surname = "Cognome richiesto";
    if (!shippingPhone) shippingErrors.phone = "Telefono di spedizione richiesto";
    if (!shippingStreet) shippingErrors.address = "Indirizzo richiesto";
    if (!shippingStreetNumber) shippingErrors.streetNumber = "N° civico richiesto";
    if (!shippingCity) {
        shippingErrors.city = "Città richiesta";
    }

    if (!shippingProvince) {
        shippingErrors.province = "Provincia richiesta";
    } else if (!/^[A-Z]{2}$/.test(shippingProvince)) {
        shippingErrors.province =
            "Provincia non valida: inserisci la sigla di 2 lettere";
    }

    if (!/^\d{5}$/.test(shippingCap)) {
        shippingErrors.cap = "CAP non valido (5 cifre)";
    }

    if (Object.keys(shippingErrors).length) {
        const err = new Error("Validation error");
        err.status = 400;
        err.errors = { shippingAddress: shippingErrors };
        throw err;
    }

    let billingAddressRef = null;
    let billingAddress = null;

    if (user?.customerType !== "piva" && hasExplicitBillingAddress) {
        const explicitBillingTaxCode =
            normalizeTaxCode(
                billingAddressRaw?.taxCode ||
                billingAddressRaw?.codiceFiscale ||
                billingAddressRaw?.fiscalCode ||
                incomingTaxCode
            ) || "";

        const billingBase = normalizeShippingAddress({
            name: billingAddressRaw?.name,
            surname: billingAddressRaw?.surname,
            email: billingAddressRaw?.email || user?.email,
            phone: billingAddressRaw?.phone || normalizedAddress?.phone || user?.phone,
            taxCode: explicitBillingTaxCode,
            address: billingAddressRaw?.address,
            streetNumber: billingAddressRaw?.streetNumber,
            city: billingAddressRaw?.city,
            province: billingAddressRaw?.province,
            cap: billingAddressRaw?.cap,
        });

        billingBase.phone =
            billingBase.phone || billingAddressRaw?.phone || normalizedAddress?.phone || user?.phone || "";

        billingBase.streetNumber =
            billingBase.streetNumber || billingAddressRaw?.streetNumber || "";

        if (explicitBillingTaxCode) {
            billingBase.taxCode = explicitBillingTaxCode;
        }

        billingAddress = {
            companyName: "",
            vatNumber: "",
            name: billingBase.name || "",
            surname: billingBase.surname || "",
            phone: billingBase.phone || "",
            email: billingBase.email || user?.email || "",
            taxCode: billingBase.taxCode || "",
            address: billingBase.address || "",
            streetNumber: billingBase.streetNumber || "",
            city: billingBase.city || "",
            province: billingBase.province || "",
            cap: billingBase.cap || "",
        };
    } else if (user?.customerType === "piva") {
        const pivaBillingError = () => {
            const err = new Error(
                "Per i clienti con Partita IVA è obbligatoria una sede legale di fatturazione salvata e completa. Aggiorna i dati del tuo account prima di completare l'ordine."
            );
            err.status = 400;
            err.errors = {
                billingAddress: "Sede legale di fatturazione mancante o incompleta",
            };
            return err;
        };

        if (!user?.billingAddressRef || !mongoose.Types.ObjectId.isValid(String(user.billingAddressRef))) {
            throw pivaBillingError();
        }

        const billingAddr = await Address.findOne({
            _id: user.billingAddressRef,
            user: userId,
        }).lean();

        if (!billingAddr?._id) {
            throw pivaBillingError();
        }

        const hasCompleteBillingAddress =
            !!String(billingAddr?.address || "").trim() &&
            !!String(billingAddr?.streetNumber || "").trim() &&
            !!String(billingAddr?.city || "").trim() &&
            !!String(billingAddr?.province || "").trim() &&
            !!String(billingAddr?.cap || "").trim();

        if (!hasCompleteBillingAddress) {
            throw pivaBillingError();
        }

        const billingTaxCode =
            normalizeTaxCode(
                user?.taxCode ||
                billingAddr?.taxCode ||
                billingAddr?.codiceFiscale ||
                billingAddr?.fiscalCode
            ) || "";

        const billingBase = normalizeShippingAddress({
            name: pickFirst(billingAddr?.name, user?.firstName),
            surname: pickFirst(billingAddr?.surname, user?.lastName),
            email: pickFirst(billingAddr?.email, user?.email),
            phone: pickFirst(billingAddr?.phone, user?.phone),
            taxCode: billingTaxCode,
            address: billingAddr?.address,
            streetNumber: billingAddr?.streetNumber,
            city: billingAddr?.city,
            province: billingAddr?.province,
            cap: billingAddr?.cap,
        });

        billingBase.phone = billingBase.phone || billingAddr?.phone || user?.phone || "";
        billingBase.streetNumber = billingBase.streetNumber || billingAddr?.streetNumber || "";

        if (billingTaxCode) {
            billingBase.taxCode = billingTaxCode;
        }

        billingAddressRef = billingAddr._id;

        billingAddress = {
            companyName: String(user?.companyName || "").trim(),
            vatNumber: normalizeVatNumber(user?.vatNumber),
            sdiCode: String(user?.sdiCode || "").trim().toUpperCase(),
            pec: String(user?.pec || "").trim().toLowerCase(),
            name: billingBase.name || "",
            surname: billingBase.surname || "",
            phone: billingBase.phone || "",
            email: billingBase.email || "",
            taxCode: billingBase.taxCode || "",
            address: billingBase.address || "",
            streetNumber: billingBase.streetNumber || "",
            city: billingBase.city || "",
            province: billingBase.province || "",
            cap: billingBase.cap || "",
        };
    } else {
        let billingAddr = null;

        if (user?.billingAddressRef && mongoose.Types.ObjectId.isValid(String(user.billingAddressRef))) {
            billingAddr = await Address.findOne({
                _id: user.billingAddressRef,
                user: userId,
            }).lean();

            if (billingAddr?._id) {
                billingAddressRef = billingAddr._id;
            }
        }

        const billingTaxCode =
            normalizeTaxCode(
                user?.taxCode ||
                billingAddr?.taxCode ||
                billingAddr?.codiceFiscale ||
                billingAddr?.fiscalCode ||
                incomingTaxCode ||
                normalizedAddress?.taxCode
            ) || "";

        const billingBase = normalizeShippingAddress({
            name: pickFirst(billingAddr?.name, normalizedAddress?.name, user?.firstName),
            surname: pickFirst(billingAddr?.surname, normalizedAddress?.surname, user?.lastName),
            email: pickFirst(billingAddr?.email, normalizedAddress?.email, user?.email),
            phone: pickFirst(billingAddr?.phone, normalizedAddress?.phone, user?.phone),
            taxCode: billingTaxCode,
            address: pickFirst(billingAddr?.address, normalizedAddress?.address),
            streetNumber: pickFirst(
                billingAddr?.streetNumber,
                normalizedAddress?.streetNumber
            ),
            city: pickFirst(
                billingAddr?.city,
                normalizedAddress?.city
            ),
            province: pickFirst(
                billingAddr?.province,
                normalizedAddress?.province
            ),
            cap: pickFirst(
                billingAddr?.cap,
                normalizedAddress?.cap
            ),
        });

        billingBase.phone = billingBase.phone || billingAddr?.phone || normalizedAddress?.phone || user?.phone || "";
        billingBase.streetNumber =
            billingBase.streetNumber || billingAddr?.streetNumber || normalizedAddress?.streetNumber || "";

        if (billingTaxCode) {
            billingBase.taxCode = billingTaxCode;
        }

        billingAddress = {
            companyName: "",
            vatNumber: "",
            name: billingBase.name || "",
            surname: billingBase.surname || "",
            phone: billingBase.phone || "",
            email: billingBase.email || "",
            taxCode: billingBase.taxCode || "",
            address: billingBase.address || "",
            streetNumber: billingBase.streetNumber || "",
            city: billingBase.city || "",
            province: billingBase.province || "",
            cap: billingBase.cap || "",
        };
    }

    const finalBillingProvince = String(
        billingAddress?.province || ""
    )
        .trim()
        .toUpperCase();

    if (!finalBillingProvince) {
        const err = new Error("Validation error");
        err.status = 400;
        err.errors = {
            billingAddress: {
                province: "Provincia di fatturazione richiesta",
            },
        };
        throw err;
    }

    if (!/^[A-Z]{2}$/.test(finalBillingProvince)) {
        const err = new Error("Validation error");
        err.status = 400;
        err.errors = {
            billingAddress: {
                province:
                    "Provincia di fatturazione non valida: inserisci la sigla di 2 lettere",
            },
        };
        throw err;
    }

    const decremented = [];
    let reservedCoupon = null;
    let order = null;

    try {
        const stockMovements = buildStockMovements(quote.items);

        for (const movement of stockMovements) {
            const res = await Product.updateOne(
                { productId: movement.productId, isActive: true, stockQty: { $gte: movement.qty } },
                { $inc: { stockQty: -movement.qty } }
            );

            if (res.modifiedCount !== 1) {
                const err = new Error(`Stock insufficiente per ${movement.productId}`);
                err.status = 409;
                err.errors = {
                    stock: { [movement.productId]: "Stock insufficiente" },
                };
                throw err;
            }

            decremented.push({ productId: movement.productId, qty: movement.qty });
        }

        if (quote.couponCodeApplied) {
            reservedCoupon = await reserveCouponUsage(quote.couponCodeApplied);
        }

        const year = new Date().getFullYear();

        const counter = await OrderCounter.findOneAndUpdate(
            { year },
            { $inc: { seq: 1 }, $setOnInsert: { year } },
            { new: true, upsert: true }
        );

        const orderNumber = 99 + counter.seq;
        const publicId = `#${year}${orderNumber}`;

        order = await Order.create({
            user: userId,
            publicId,
            status: "pending_payment",
            items: quote.items,

            ...(normalizedPaymentMethod === "bank_transfer"
                ? {
                    paymentProvider: "bank_transfer",
                    paymentMethodType: "bank_transfer",
                    paymentMethodLabel: "Bonifico",
                }
                : normalizedPaymentMethod === "stripe"
                    ? {
                        paymentProvider: "stripe",
                        paymentMethodType: "stripe",
                        paymentMethodLabel: "Stripe",
                    }
                    : {}),

            shippingAddress: normalizedAddress,
            shippingAddressRef,

            billingAddress,
            billingAddressRef,

            subtotalCents: quote.subtotalCents,
            discountCents: quote.discountCents,
            couponCodeApplied: quote.couponCodeApplied || null,
            couponDiscountCents: quote?.discountBreakdown?.couponDiscountCents ?? 0,
            globalDiscountCents: quote?.discountBreakdown?.globalDiscountCents ?? 0,

            partnerRef: quote.partnerRef || null,
            partnerCouponCodeApplied: quote.partnerCouponCodeApplied || null,
            partnerName: quote.partnerName || "",
            partnerActivationEligible: !!quote.partnerActivationEligible,

            discountLabel: quote.discountLabel,
            shippingCents: quote.shippingCents,
            totalCents: quote.totalCents,
            discountType: quote.discountType,
            note,
        });

        if (reservedCoupon && (reservedCoupon.ownerUser || reservedCoupon.isRewardCoupon)) {
            await markPersonalCouponAsUsed(reservedCoupon, order._id, userId);
        }

        return { order, quote };
    } catch (err) {
        if (order?._id) {
            try {
                await Order.deleteOne({ _id: order._id });
            } catch { }
        }

        if (reservedCoupon?._id) {
            try {
                await releaseCouponReservation(quote.couponCodeApplied, order?._id || null);
            } catch { }
        }

        for (const d of decremented) {
            try {
                await Product.updateOne({ productId: d.productId }, { $inc: { stockQty: d.qty } });
            } catch { }
        }

        throw err;
    }
}


async function listMyOrders(userId) {
    return Order.find({ user: userId })
        .sort({ createdAt: -1 })
        .lean();
}

async function demoMarkPaid(userId, orderId) {
    if (process.env.NODE_ENV === "production") {
        const err = new Error("Not found");
        err.status = 404;
        throw err;
    }

    const order = await Order.findOne({ _id: orderId, user: userId });
    if (!order) {
        const err = new Error("Order not found");
        err.status = 404;
        throw err;
    }

    const previousStatus = String(order.status || "").trim();

    order.status = "paid";
    await order.save();

    if (previousStatus !== "paid") {
        try {
            await activatePartnerAssociationFromOrder(order);
        } catch (e) {
            console.error("activatePartnerAssociationFromOrder (demo paid) failed:", e?.message || e);
        }
    }

    return order;
}

const ALLOWED_ORDER_STATUSES = new Set([
    "pending_payment",
    "paid",
    "processing",
    "shipped",
    "completed",
    "cancelled",
    "refunded",
]);

function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function clipStr(v, maxLen) {
    const s = String(v ?? "").trim();
    if (!s) return "";
    return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function looksLikeUrl(s) {
    const v = String(s || "").trim().toLowerCase();
    return v.startsWith("http://") || v.startsWith("https://") || v.startsWith("www.");
}

function normalizeUrlInput(s) {
    const v = String(s || "").trim();
    if (!v) return "";
    if (/^https?:\/\//i.test(v)) return v;
    return `https://${v}`;
}

function isValidHttpUrl(s) {
    try {
        const u = new URL(String(s));
        return u.protocol === "http:" || u.protocol === "https:";
    } catch {
        return false;
    }
}

function buildCreatedAtRange({ year, month, week } = {}) {
    const y = Number(year);
    const m = Number(month);
    const w = Number(week);

    if (!Number.isInteger(y)) return null;

    if (Number.isInteger(w)) {
        const jan4 = new Date(Date.UTC(y, 0, 4));
        const jan4Day = jan4.getUTCDay() || 7; // domenica -> 7
        const week1Monday = new Date(Date.UTC(y, 0, 4 - (jan4Day - 1)));

        const start = new Date(week1Monday);
        start.setUTCDate(week1Monday.getUTCDate() + (w - 1) * 7);

        const end = new Date(start);
        end.setUTCDate(start.getUTCDate() + 7);

        return { start, end };
    }

    if (Number.isInteger(m)) {
        const start = new Date(Date.UTC(y, m - 1, 1));
        const end = new Date(Date.UTC(y, m, 1));
        return { start, end };
    }

    return {
        start: new Date(Date.UTC(y, 0, 1)),
        end: new Date(Date.UTC(y + 1, 0, 1)),
    };
}

async function adminSetOrderStatus(orderId, newStatus, shipment) {
    const id = String(orderId || "").trim();
    const status = String(newStatus || "").trim();

    if (!id) {
        const err = new Error("Order id required");
        err.status = 400;
        throw err;
    }

    if (!status) {
        const err = new Error("Validation error");
        err.status = 400;
        err.errors = { status: "Status richiesto" };
        throw err;
    }

    if (!ALLOWED_ORDER_STATUSES.has(status)) {
        const err = new Error("Validation error");
        err.status = 400;
        err.errors = {
            status: `Status non valido. Ammessi: ${Array.from(ALLOWED_ORDER_STATUSES).join(", ")}`,
        };
        throw err;
    }

    const order = await Order.findById(id);
    if (!order) {
        const err = new Error("Order not found");
        err.status = 404;
        throw err;
    }

    const previousStatus = String(order.status || "").trim();

    const shipObj = shipment && typeof shipment === "object" ? shipment : null;

    const inCarrierName = clipStr(shipObj?.carrierName, 60);
    let inTrackingCode = clipStr(shipObj?.trackingCode, 120);
    let inTrackingUrl = clipStr(shipObj?.trackingUrl, 500);

    if (inTrackingCode && looksLikeUrl(inTrackingCode)) {
        const err = new Error("Validation error");
        err.status = 400;
        err.errors = { shipment: "Il codice tracking non può essere un link" };
        throw err;
    }

    if (inTrackingUrl) {
        inTrackingUrl = normalizeUrlInput(inTrackingUrl);
        if (!isValidHttpUrl(inTrackingUrl)) {
            const err = new Error("Validation error");
            err.status = 400;
            err.errors = { shipment: "Link tracking non valido" };
            throw err;
        }
    }

    const hasIncomingTracking = !!(inCarrierName || inTrackingCode || inTrackingUrl);

    const existingCarrierName = order?.shipment?.carrierName ? String(order.shipment.carrierName).trim() : "";
    const existingTrackingCode = order?.shipment?.trackingCode ? String(order.shipment.trackingCode).trim() : "";
    const existingTrackingUrl = order?.shipment?.trackingUrl ? String(order.shipment.trackingUrl).trim() : "";

    const finalTrackingCodeForValidation = (inTrackingCode || existingTrackingCode).trim();
    const finalTrackingUrlForValidation = (inTrackingUrl || existingTrackingUrl).trim();

    const hasFinalTrackingCode = Boolean(
        finalTrackingCodeForValidation
    );

    const hasFinalTrackingUrl = Boolean(
        finalTrackingUrlForValidation
    );

    const hasAnyFinalTracking =
        hasFinalTrackingCode || hasFinalTrackingUrl;

    const hasCompleteFinalTracking =
        hasFinalTrackingCode && hasFinalTrackingUrl;

    if (
        status === "shipped" &&
        hasAnyFinalTracking &&
        !hasCompleteFinalTracking
    ) {
        const err = new Error("Validation error");
        err.status = 400;
        err.errors = {
            shipment:
                "Inserisci sia il codice tracking sia il link tracking, oppure lasciali entrambi vuoti",
        };
        throw err;
    }

    order.status = status;

    if (hasIncomingTracking) {
        order.shipment = order.shipment || {};
        if (inCarrierName) order.shipment.carrierName = inCarrierName;
        if (inTrackingCode) order.shipment.trackingCode = inTrackingCode;
        if (inTrackingUrl) order.shipment.trackingUrl = inTrackingUrl;
    }

    if (status === "shipped") {
        order.shipment = order.shipment || {};
        if (!order.shipment.shippedAt) order.shipment.shippedAt = new Date();
    }

    await order.save();

    if (order.status === "paid" && previousStatus !== "paid") {
        try {
            await activatePartnerAssociationFromOrder(order);
        } catch (e) {
            console.error("activatePartnerAssociationFromOrder (admin paid) failed:", e?.message || e);
        }
    }

    if (order.status === "paid") {
        try {
            const ordersCol = mongoose.connection.collection("orders");
            const raw = await ordersCol.findOne(
                { _id: order._id },
                { projection: { paymentEmailSentAt: 1 } }
            );

            if (raw?.paymentEmailSentAt) {
                // già inviata, skip
            } else {
                const user = await User.findById(order.user).select("email").lean();

                const to = order?.shippingAddress?.email || user?.email || null;

                if (to) {
                    await sendOrderPaymentConfirmedEmail({ to, order, includeItems: true });

                    await ordersCol.updateOne(
                        { _id: order._id, paymentEmailSentAt: { $exists: false } },
                        { $set: { paymentEmailSentAt: new Date() } }
                    );
                } else {
                    console.warn("adminSetOrderStatus: email pagamento non inviata (destinatario mancante)", {
                        orderId: String(order._id),
                        publicId: order.publicId,
                    });
                }
            }
        } catch (e) {
            console.error("sendOrderPaymentConfirmedEmail (admin paid) failed:", e?.message || e);
        }
    }

    if (order.status === "shipped") {
        order.shipment = order.shipment || {};

        const alreadyNotified = !!order.shipment.notifiedAt;
        const finalTrackingCode = order.shipment.trackingCode ? String(order.shipment.trackingCode).trim() : "";
        const finalTrackingUrl = order.shipment.trackingUrl ? String(order.shipment.trackingUrl).trim() : "";
        const finalCarrierName = order.shipment.carrierName ? String(order.shipment.carrierName).trim() : "";

        const canSend = !!(finalTrackingCode && finalTrackingUrl);

        if (!alreadyNotified && canSend) {
            const user = await User.findById(order.user).select("email firstName").lean();

            if (user?.email) {
                try {
                    await sendShipmentEmail({
                        to: user.email,
                        name: user.firstName,
                        publicId: order.publicId || `#${order._id}`,
                        carrierName: finalCarrierName,
                        trackingCode: finalTrackingCode,
                        trackingUrl: finalTrackingUrl,
                    });

                    order.shipment.notifiedAt = new Date();
                    await order.save();
                } catch (e) {
                    console.error("sendShipmentEmail failed:", e?.message || e);
                }
            }
        }
    }

    return order;
}

async function adminSetOrderAdminFlags(
    orderId,
    flags = {}
) {
    const id = String(orderId || "").trim();

    if (!id) {
        const err =
            new Error("Order id required");

        err.status = 400;
        throw err;
    }

    const hasIsInvoiced =
        typeof flags.isInvoiced === "boolean";

    const hasIsWaybillCreated =
        typeof flags.isWaybillCreated ===
        "boolean";

    const hasIsLargePackage =
        typeof flags.isLargePackage ===
        "boolean";

    if (
        !hasIsInvoiced &&
        !hasIsWaybillCreated &&
        !hasIsLargePackage
    ) {
        const err =
            new Error("Validation error");

        err.status = 400;

        err.errors = {
            adminFlags:
                "Inserisci almeno un valore amministrativo valido",
        };

        throw err;
    }

    const order =
        await Order.findById(id);

    if (!order) {
        const err =
            new Error("Order not found");

        err.status = 404;
        throw err;
    }

    if (hasIsInvoiced) {
        const wasInvoiced =
            Boolean(order.isInvoiced);

        order.isInvoiced =
            flags.isInvoiced;

        if (
            flags.isInvoiced &&
            !wasInvoiced
        ) {
            order.invoicedAt =
                new Date();
        }

        if (!flags.isInvoiced) {
            order.invoicedAt = null;
        }
    }

    if (hasIsWaybillCreated) {
        const wasWaybillCreated =
            Boolean(
                order.isWaybillCreated
            );

        order.isWaybillCreated =
            flags.isWaybillCreated;

        if (
            flags.isWaybillCreated &&
            !wasWaybillCreated
        ) {
            order.waybillCreatedAt =
                new Date();
        }

        if (!flags.isWaybillCreated) {
            order.waybillCreatedAt =
                null;
        }
    }

    if (hasIsLargePackage) {
        order.isLargePackage =
            flags.isLargePackage;
    }

    await order.save();

    return order;
}

async function adminSendBankReminder(orderId) {
    const id = String(orderId || "").trim();

    if (!id) {
        const err = new Error("Order id required");
        err.status = 400;
        throw err;
    }

    const order = await Order.findById(id);
    if (!order) {
        const err = new Error("Order not found");
        err.status = 404;
        throw err;
    }

    if (order.status !== "pending_payment") {
        const err = new Error("Il sollecito può essere inviato solo per ordini in attesa di pagamento");
        err.status = 400;
        throw err;
    }

    if (!isBankTransferOrder(order)) {
        const err = new Error("Il sollecito è disponibile solo per ordini con pagamento tramite bonifico");
        err.status = 400;
        throw err;
    }

    const user = await User.findById(order.user)
        .select("email firstName lastName")
        .lean();

    const to = String(order?.shippingAddress?.email || user?.email || "").trim();
    if (!to) {
        const err = new Error("Email cliente non disponibile");
        err.status = 400;
        throw err;
    }

    const name = String(
        order?.shippingAddress?.name ||
        user?.firstName ||
        ""
    ).trim();

    await sendBankTransferReminderEmail({
        to,
        name,
        order,
        deadlineHours: 24,
    });

    order.paymentReminderSentAt = new Date();
    await order.save();

    return order;
}

async function adminListOrders({
    page = 1,
    limit = 20,
    status,
    q,
    year,
    month,
    week,
    invoiceStatus,
    waybillStatus,
} = {}) {
    const filter = {};

    if (status) {
        filter.status = String(status).trim();
    }

    if (invoiceStatus === "pending") {
        filter.isInvoiced = { $ne: true };
    } else if (invoiceStatus === "done") {
        filter.isInvoiced = true;
    }

    if (waybillStatus === "pending") {
        filter.isWaybillCreated = { $ne: true };
    } else if (waybillStatus === "done") {
        filter.isWaybillCreated = true;
    }

    const createdAtRange = buildCreatedAtRange({
        year,
        month,
        week,
    });
    if (createdAtRange) {
        filter.createdAt = {
            $gte: createdAtRange.start,
            $lt: createdAtRange.end,
        };
    }

    let or = null;

    if (q) {
        const query = String(q).trim();
        if (query) {
            const rx = new RegExp(escapeRegExp(query), "i");

            or = [{ publicId: rx }];

            const users = await User.find({
                $or: [
                    { email: rx },
                    { firstName: rx },
                    { lastName: rx },
                    { companyName: rx },
                    { vatNumber: rx },
                    { taxCode: rx },
                    { sdiCode: rx },
                    { pec: rx },
                ],
            })
                .select("_id")
                .lean();

            if (users.length) {
                or.push({ user: { $in: users.map((u) => u._id) } });
            }
        }
    }

    if (or) filter.$or = or;

    const skip = (Math.max(1, page) - 1) * Math.max(1, limit);

    const total = await Order.countDocuments(filter);

    const orders = await Order.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Math.max(1, limit))
        .populate("user", "email firstName lastName customerType role companyName vatNumber taxCode sdiCode pec billingAddressRef")
        .lean();

    return {
        page: Math.max(1, page),
        limit: Math.max(1, limit),
        total,
        pages: Math.max(1, Math.ceil(total / Math.max(1, limit))),
        orders,
    };
}

async function adminGetOrder(idOrPublicId) {
    const raw = String(idOrPublicId || "").trim();
    if (!raw) {
        const err = new Error("Order id required");
        err.status = 400;
        throw err;
    }

    const isObjectId = mongoose.Types.ObjectId.isValid(raw);
    const query = isObjectId ? { _id: raw } : { publicId: raw };

    const order = await Order.findOne(query)
        .populate("user", "email firstName lastName customerType role companyName vatNumber taxCode sdiCode pec billingAddressRef")
        .lean();

    if (!order) {
        const err = new Error("Order not found");
        err.status = 404;
        throw err;
    }

    return order;
}

async function adminGetDashboardStats({ range = "week", year = null, month = null } = {}) {
    const TZ = "Europe/Rome";

    const inProgressStatuses = ["paid", "processing"];
    const shippedStatus = "shipped";
    const revenueStatuses = ["paid", "processing", "shipped", "completed"];

    const RANGES = new Set(["day", "week", "month", "year"]);
    const r = RANGES.has(String(range)) ? String(range) : "week";

    const yearNum = Number(year);
    const monthNum = Number(month);

    const hasYear = Number.isInteger(yearNum) && yearNum >= 2000 && yearNum <= 3000;
    const hasMonth = Number.isInteger(monthNum) && monthNum >= 1 && monthNum <= 12;

    const monthNames = [
        "Gennaio",
        "Febbraio",
        "Marzo",
        "Aprile",
        "Maggio",
        "Giugno",
        "Luglio",
        "Agosto",
        "Settembre",
        "Ottobre",
        "Novembre",
        "Dicembre",
    ];

    const daysBack =
        r === "day" ? 0 :
            r === "week" ? 6 :
                0;

    const rangeLabel =
        r === "year"
            ? (hasYear ? `Anno ${yearNum}` : "Anno corrente")
            : r === "month"
                ? (hasYear && hasMonth ? `${monthNames[monthNum - 1]} ${yearNum}` : "Mese corrente")
                : r === "day"
                    ? "Oggi"
                    : "Ultimi 7 giorni";

    const [result] = await Order.aggregate([
        {
            $addFields: {
                __rangeStart:
                    r === "year"
                        ? (hasYear
                            ? { $dateFromParts: { year: yearNum, month: 1, day: 1, timezone: TZ } }
                            : { $dateTrunc: { date: "$$NOW", unit: "year", timezone: TZ } }
                        )
                        : r === "month"
                            ? (hasYear && hasMonth
                                ? { $dateFromParts: { year: yearNum, month: monthNum, day: 1, timezone: TZ } }
                                : { $dateTrunc: { date: "$$NOW", unit: "month", timezone: TZ } }
                            )
                            : {
                                $dateSubtract: {
                                    startDate: { $dateTrunc: { date: "$$NOW", unit: "day", timezone: TZ } },
                                    unit: "day",
                                    amount: daysBack,
                                },
                            },

                __rangeEnd:
                    r === "year"
                        ? (hasYear
                            ? { $dateFromParts: { year: yearNum + 1, month: 1, day: 1, timezone: TZ } }
                            : {
                                $dateAdd: {
                                    startDate: { $dateTrunc: { date: "$$NOW", unit: "year", timezone: TZ } },
                                    unit: "year",
                                    amount: 1,
                                },
                            }
                        )
                        : r === "month"
                            ? (hasYear && hasMonth
                                ? {
                                    $dateAdd: {
                                        startDate: { $dateFromParts: { year: yearNum, month: monthNum, day: 1, timezone: TZ } },
                                        unit: "month",
                                        amount: 1,
                                    },
                                }
                                : {
                                    $dateAdd: {
                                        startDate: { $dateTrunc: { date: "$$NOW", unit: "month", timezone: TZ } },
                                        unit: "month",
                                        amount: 1,
                                    },
                                }
                            )
                            : "$$NOW",
            },
        },
        {
            $facet: {
                ordersInRange: [
                    {
                        $match: {
                            $expr: {
                                $and: [
                                    { $gte: ["$createdAt", "$__rangeStart"] },
                                    { $lt: ["$createdAt", "$__rangeEnd"] },
                                ],
                            },
                        },
                    },
                    { $count: "count" },
                ],

                inProgressInRange: [
                    {
                        $match: {
                            status: { $in: inProgressStatuses },
                            $expr: {
                                $and: [
                                    { $gte: ["$createdAt", "$__rangeStart"] },
                                    { $lt: ["$createdAt", "$__rangeEnd"] },
                                ],
                            },
                        },
                    },
                    { $count: "count" },
                ],

                shippedInRange: [
                    {
                        $match: {
                            status: shippedStatus,
                            $expr: {
                                $and: [
                                    { $gte: ["$createdAt", "$__rangeStart"] },
                                    { $lt: ["$createdAt", "$__rangeEnd"] },
                                ],
                            },
                        },
                    },
                    { $count: "count" },
                ],

                revenueInRange: [
                    {
                        $match: {
                            status: { $in: revenueStatuses },
                            $expr: {
                                $and: [
                                    { $gte: ["$createdAt", "$__rangeStart"] },
                                    { $lt: ["$createdAt", "$__rangeEnd"] },
                                ],
                            },
                        },
                    },
                    { $group: { _id: null, totalCents: { $sum: "$totalCents" }, orders: { $sum: 1 } } },
                ],
            },
        },
    ]);

    const orders = result?.ordersInRange?.[0]?.count || 0;
    const inProgress = result?.inProgressInRange?.[0]?.count || 0;
    const shipped = result?.shippedInRange?.[0]?.count || 0;

    const revenueTotalCents = result?.revenueInRange?.[0]?.totalCents || 0;
    const revenueOrders = result?.revenueInRange?.[0]?.orders || 0;

    return {
        range: r,
        rangeLabel,
        orders,
        inProgress,
        shipped,
        revenue: { totalCents: revenueTotalCents, orders: revenueOrders },
    };
}

async function adminGetDashboardYears() {
    const TZ = "Europe/Rome";

    const rows = await Order.aggregate([
        {
            $group: {
                _id: { $year: { date: "$createdAt", timezone: TZ } },
            },
        },
        { $sort: { _id: 1 } },
    ]);

    const years = rows.map((r) => Number(r._id)).filter((y) => Number.isFinite(y));

    const currentYear = new Date().getFullYear();
    if (!years.length) return { years: [currentYear] };

    if (!years.includes(currentYear)) years.push(currentYear);

    years.sort((a, b) => a - b);

    return { years };
}

async function adminGetSoldProducts({ year, month } = {}) {
    const soldStatuses = ["paid", "processing", "shipped", "completed"];

    const match = {
        status: { $in: soldStatuses },
    };

    const createdAtRange = buildCreatedAtRange({ year, month });
    if (createdAtRange) {
        match.createdAt = {
            $gte: createdAtRange.start,
            $lt: createdAtRange.end,
        };
    }


    const componentProducts = await Product.find({
        productId: { $in: KIT_COMPONENT_IDS },
    })
        .select("productId name")
        .lean();


    const componentNameMap = new Map(
        componentProducts.map((p) => [
            String(p?.productId || "").trim(),
            String(p?.name || p?.productId || "").trim() || String(p?.productId || "").trim(),
        ])
    );

    const orders = await Order.find(match)
        .select("items status createdAt publicId")
        .lean();

    const map = new Map();

    function addQty(productKeyRaw, nameRaw, qtyRaw) {
        const productKey = String(productKeyRaw || "").trim();
        const qty = Math.max(0, Math.trunc(Number(qtyRaw) || 0));
        const name = String(nameRaw || productKey || "Prodotto").trim() || "Prodotto";

        if (!productKey || !qty) return;

        const current = map.get(productKey) || {
            productKey,
            name,
            qtySold: 0,
        };

        current.qtySold += qty;
        if (!current.name && name) current.name = name;

        map.set(productKey, current);
    }

    for (const order of orders) {
        const items = Array.isArray(order?.items) ? order.items : [];

        for (const item of items) {
            const qty = Math.max(
                0,
                Math.trunc(Number(item?.qty ?? item?.quantity ?? 0) || 0)
            );

            if (!qty) continue;

            const lineKey = String(
                item?.productSlug ||
                item?.productId ||
                item?.id ||
                item?.name ||
                ""
            ).trim();

            if (!lineKey) continue;


            const bundleComponentIds = getBundleComponentIds(lineKey);

            if (bundleComponentIds) {
                for (const componentId of bundleComponentIds) {
                    addQty(
                        componentId,
                        componentNameMap.get(componentId) || componentId,
                        qty
                    );
                }
                continue;
            }


            addQty(
                lineKey,
                String(item?.name || lineKey || "Prodotto").trim(),
                qty
            );
        }
    }

    const products = Array.from(map.values()).sort((a, b) => {
        const qtyDiff = Number(b.qtySold || 0) - Number(a.qtySold || 0);
        if (qtyDiff !== 0) return qtyDiff;
        return String(a.name || "").localeCompare(String(b.name || ""), "it");
    });

    const totalPiecesSold = products.reduce(
        (sum, p) => sum + (Number(p.qtySold) || 0),
        0
    );

    return {
        totalPiecesSold,
        totalDistinctProducts: products.length,
        products,
    };
}

async function adminCancelOrderAndRestock(id) {
    const order = await Order.findById(id);
    if (!order) {
        const err = new Error("Order not found");
        err.status = 404;
        throw err;
    }

    if (["cancelled", "refunded", "completed"].includes(order.status)) {
        return order;
    }

    if (order.status === "pending_payment") {
        const stockMovements = buildStockMovements(order.items || []);

        for (const movement of stockMovements) {
            await Product.updateOne(
                { productId: movement.productId },
                { $inc: { stockQty: movement.qty } }
            );
        }
    }

    if (order.couponCodeApplied) {
        await releaseCouponReservation(order.couponCodeApplied, order._id);
    }

    order.status = "cancelled";
    await order.save();
    return order;
}

module.exports = {
    computeQuote,
    createOrder,
    listMyOrders,
    demoMarkPaid,
    adminListOrders,
    adminGetOrder,
    adminSetOrderStatus,
    adminSetOrderAdminFlags,
    adminGetDashboardStats,
    adminCancelOrderAndRestock,
    adminGetDashboardYears,
    adminGetSoldProducts,
    adminSendBankReminder,
    activatePartnerAssociationFromOrder,
};


