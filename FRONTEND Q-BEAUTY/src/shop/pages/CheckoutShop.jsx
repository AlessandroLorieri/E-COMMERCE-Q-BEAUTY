import { useNavigate, Link, useSearchParams } from "react-router-dom";
import { useShop } from "../context/ShopContext";
import { toCents, formatEURFromCents } from "../utils/money";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "../context/AuthContext";
import BrandSpinner from "../components/BrandSpinner";
import Seo from "../../components/Seo";
import PopupSpedizioni from "../../components/PopupSpedizioni";


import "./CheckoutShop.css";

export default function CheckoutShop() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();

    const {
        cart,
        quote,
        clearCart,
        createOrder,
        updateAddress,
        quoteLoading,
        quoteError,
        fetchMyAddresses,
        fetchMyOrders,
        createAddress,
        orderNote,
    } = useShop();


    const { user, loading, authFetch } = useAuth();

    const quoteItems = Array.isArray(quote?.items) ? quote.items : [];

    const quoteReady =
        !quoteLoading &&
        !quoteError &&
        cart.length > 0 &&
        quoteItems.length === cart.length &&
        cart.every((product) =>
            quoteItems.some(
                (item) =>
                    String(item?.productRef || "") === String(product.id) &&
                    Number(item?.qty) === Number(product.qty)
            )
        );


    const [form, setForm] = useState({
        name: "",
        surname: "",
        companyName: "",
        phone: "",
        address: "",
        streetNumber: "",
        city: "",
        province: "",
        cap: "",
    });

    const [billingSameAsShipping, setBillingSameAsShipping] = useState(false);

    const [billingForm, setBillingForm] = useState({
        name: "",
        surname: "",
        taxCode: "",
        address: "",
        streetNumber: "",
        city: "",
        province: "",
        cap: "",
    });

    const [fieldErrors, setFieldErrors] = useState({});
    const [submitError, setSubmitError] = useState("");
    const [submitting, setSubmitting] = useState(false);

    const [paying, setPaying] = useState(false);
    const [banking, setBanking] = useState(false);

    const [paymentNotice, setPaymentNotice] = useState("");
    const [retryOrderId, setRetryOrderId] = useState("");

    const [addresses, setAddresses] = useState([]);
    const [addressesLoading, setAddressesLoading] = useState(false);
    const [addressesLoaded, setAddressesLoaded] = useState(false);

    const shippingAddresses = useMemo(() => {
        return addresses.filter((a) => {
            const label = String(a?.label || "")
                .trim()
                .toLowerCase();

            return label !== "sede legale";
        });
    }, [addresses]);

    const [addressMode, setAddressMode] = useState("new");
    const [selectedAddressId, setSelectedAddressId] = useState("");
    const [saveToAddressBook, setSaveToAddressBook] = useState(true);
    const [addressLabel, setAddressLabel] = useState("Casa");
    const [italyConfirmed, setItalyConfirmed] = useState(false);

    useEffect(() => {
        if (loading) return;
        if (!user) navigate("/shop/login?next=/shop/checkout", { replace: true });
    }, [user, loading, navigate]);

    useEffect(() => {
        const canceled = searchParams.get("canceled");
        const oid = searchParams.get("orderId");

        if (canceled === "1") {
            setPaymentNotice("Pagamento annullato. Puoi riprovare quando vuoi.");
            if (oid) setRetryOrderId(oid);
        } else {
            setPaymentNotice("");
            setRetryOrderId("");
        }
    }, [searchParams]);

    useEffect(() => {
        let alive = true;

        async function loadAddresses() {
            if (loading) return;
            if (!user) return;

            setAddressesLoading(true);
            setAddressesLoaded(false);

            try {
                const list = await fetchMyAddresses();
                if (!alive) return;

                const safeList = Array.isArray(list) ? list : [];

                setAddresses(safeList);
                setAddressesLoaded(true);

                const safeShippingList = safeList.filter((a) => {
                    const label = String(a?.label || "")
                        .trim()
                        .toLowerCase();

                    return label !== "sede legale";
                });

                if (safeShippingList.length > 0) {
                    const def =
                        safeShippingList.find((a) => a.isDefault) ||
                        safeShippingList[0];
                    setSelectedAddressId(def?._id || "");
                    setAddressMode("saved");

                    setForm((prev) => ({
                        ...prev,
                        name: normalizeHumanText(def.name || prev.name),
                        surname: normalizeHumanText(def.surname || prev.surname),
                        companyName: def.companyName || prev.companyName,
                        phone: def.phone || prev.phone,
                        address: def.address || prev.address,
                        streetNumber: def.streetNumber || prev.streetNumber,
                        city: normalizeHumanText(def.city || prev.city),
                        province: normalizeProvince(
                            def.province || prev.province
                        ),
                        cap: def.cap || prev.cap,
                    }));
                } else {
                    setSelectedAddressId("");
                    setAddressMode("new");
                }
            } catch (err) {
                console.error("fetchMyAddresses error:", err);
            } finally {
                if (!alive) return;
                setAddressesLoading(false);
            }
        }

        loadAddresses();

        return () => {
            alive = false;
        };
    }, [user, loading, fetchMyAddresses]);

    function handleSelectSaved(id) {
        setSelectedAddressId(id);

        const a = shippingAddresses.find(
            (x) => String(x._id) === String(id)
        );
        if (!a) return;

        setForm((prev) => ({
            ...prev,
            name: normalizeHumanText(a.name || ""),
            surname: normalizeHumanText(a.surname || ""),
            companyName: a.companyName || "",
            phone: a.phone || "",
            address: a.address || "",
            streetNumber: a.streetNumber || "",
            city: normalizeHumanText(a.city || ""),
            province: normalizeProvince(a.province || ""),
            cap: a.cap || "",
        }));

        setFieldErrors({});
        setSubmitError("");
    }

    function switchToNew() {
        setAddressMode("new");
        setSelectedAddressId("");
        setForm((prev) => ({
            ...prev,
            name: "",
            surname: "",
            companyName: "",
            phone: "",
            address: "",
            streetNumber: "",
            city: "",
            province: "",
            cap: "",
        }));
        setFieldErrors({});
        setSubmitError("");
    }

    function onChange(e) {
        const { name, value } = e.target;

        const nextValue =
            name === "province"
                ? normalizeProvince(value)
                : value;

        setForm((prev) => ({
            ...prev,
            [name]: nextValue,
        }));
        setSubmitError("");

        setFieldErrors((prev) => {
            if (!prev[name]) return prev;
            const next = { ...prev };
            delete next[name];
            return next;
        });
    }

    function onBillingChange(e) {
        const { name, value } = e.target;

        const nextValue =
            name === "province"
                ? normalizeProvince(value)
                : value;

        setBillingForm((prev) => ({
            ...prev,
            [name]: nextValue,
        }));
        setSubmitError("");

        const errorKeyMap = {
            name: "billingName",
            surname: "billingSurname",
            taxCode: "billingTaxCode",
            address: "billingAddress",
            streetNumber: "billingStreetNumber",
            city: "billingCity",
            province: "billingProvince",
            cap: "billingCap",
        };

        const errorKey = errorKeyMap[name];

        setFieldErrors((prev) => {
            if (!errorKey || !prev[errorKey]) return prev;
            const next = { ...prev };
            delete next[errorKey];
            return next;
        });
    }

    function onToggleBillingSameAsShipping(checked) {
        setBillingSameAsShipping(checked);
        setSubmitError("");

        setFieldErrors((prev) => {
            const next = { ...prev };
            delete next.billingName;
            delete next.billingSurname;
            delete next.billingAddress;
            delete next.billingStreetNumber;
            delete next.billingCity;
            delete next.billingProvince;
            delete next.billingCap;
            return next;
        });
    }

    function normalizeHumanText(value) {
        return String(value || "")
            .trim()
            .toLowerCase()
            .replace(/\s+/g, " ")
            .replace(/(^|[\s'-])([a-zà-öø-ÿ])/g, (_, sep, ch) => `${sep}${ch.toUpperCase()}`);
    }

    function normalizeProvince(value) {
        return String(value || "")
            .trim()
            .replace(/[^a-zA-Z]/g, "")
            .slice(0, 2)
            .toUpperCase();
    }

    function normalizeTaxCode(v) {
        return String(v || "").trim().toUpperCase();
    }

    function isValidCodiceFiscale(cfRaw) {
        const cf = normalizeTaxCode(cfRaw);

        // 16 caratteri, lettere o numeri (omocodia inclusa)
        if (!/^[A-Z0-9]{16}$/.test(cf)) return false;

        // tabelle ufficiali per il carattere di controllo
        const odd = {
            "0": 1, "1": 0, "2": 5, "3": 7, "4": 9, "5": 13, "6": 15, "7": 17, "8": 19, "9": 21,
            A: 1, B: 0, C: 5, D: 7, E: 9, F: 13, G: 15, H: 17, I: 19, J: 21,
            K: 2, L: 4, M: 18, N: 20, O: 11, P: 3, Q: 6, R: 8, S: 12, T: 14,
            U: 16, V: 10, W: 22, X: 25, Y: 24, Z: 23,
        };

        const even = {
            "0": 0, "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9,
            A: 0, B: 1, C: 2, D: 3, E: 4, F: 5, G: 6, H: 7, I: 8, J: 9,
            K: 10, L: 11, M: 12, N: 13, O: 14, P: 15, Q: 16, R: 17, S: 18, T: 19,
            U: 20, V: 21, W: 22, X: 23, Y: 24, Z: 25,
        };

        let sum = 0;
        for (let i = 0; i < 15; i++) {
            const ch = cf[i];
            // posizione 1-based: 1,3,5... = odd  -> 0-based i=0,2,4...
            sum += (i % 2 === 0 ? odd[ch] : even[ch]);
            if (Number.isNaN(sum)) return false;
        }

        const expected = String.fromCharCode((sum % 26) + 65);
        return cf[15] === expected;
    }

    const storedTaxCode = useMemo(() => {
        // Prendo CF/P.IVA da user (nome campo può variare: metto più tentativi)
        const u = user || {};
        const candidates = [
            u?.taxCode,
            u?.codiceFiscale,
            u?.fiscalCode,
            u?.taxId,
            u?.vatNumber,
            u?.vat,
            u?.piva,
            u?.partitaIva,
        ];
        const found = candidates.find((v) => String(v || "").trim());
        return normalizeTaxCode(found);
    }, [user]);

    const isVatUser = useMemo(() => {
        const u = user || {};
        return Boolean(
            u?.isBusiness ||
            u?.isCompany ||
            u?.customerType === "business" ||
            u?.customerType === "piva" ||
            (storedTaxCode && /^\d{11}$/.test(String(storedTaxCode)))
        );
    }, [user, storedTaxCode]);

    const vatBillingAddress = useMemo(() => {
        if (!isVatUser) return null;

        const billingAddressId = String(
            user?.billingAddressRef || ""
        ).trim();

        if (billingAddressId) {
            const byId = addresses.find(
                (a) => String(a?._id || "") === billingAddressId
            );

            if (byId) return byId;
        }

        return (
            addresses.find(
                (a) =>
                    String(a?.label || "")
                        .trim()
                        .toLowerCase() === "sede legale"
            ) || null
        );
    }, [isVatUser, user, addresses]);

    const vatBillingMissingFields = useMemo(() => {
        if (!isVatUser || !addressesLoaded) return [];

        const missing = [];

        if (!String(user?.companyName || "").trim()) {
            missing.push("ragione sociale");
        }

        if (!String(user?.vatNumber || "").trim()) {
            missing.push("Partita IVA");
        }

        if (!String(user?.taxCode || "").trim()) {
            missing.push("codice fiscale");
        }

        const hasSdiOrPec =
            Boolean(String(user?.sdiCode || "").trim()) ||
            Boolean(String(user?.pec || "").trim());

        if (!hasSdiOrPec) {
            missing.push("Codice SDI o PEC");
        }

        if (!vatBillingAddress) {
            missing.push("sede legale di fatturazione");
            return missing;
        }

        if (!String(vatBillingAddress?.address || "").trim()) {
            missing.push("indirizzo della sede legale");
        }

        if (!String(vatBillingAddress?.streetNumber || "").trim()) {
            missing.push("numero civico della sede legale");
        }

        if (!String(vatBillingAddress?.city || "").trim()) {
            missing.push("città della sede legale");
        }

        const province = normalizeProvince(
            vatBillingAddress?.province
        );

        if (!/^[A-Z]{2}$/.test(province)) {
            missing.push("provincia della sede legale");
        }

        const cap = String(
            vatBillingAddress?.cap || ""
        ).trim();

        if (!/^\d{5}$/.test(cap)) {
            missing.push("CAP della sede legale");
        }

        return missing;
    }, [
        isVatUser,
        addressesLoaded,
        user,
        vatBillingAddress,
    ]);

    const isVatBillingIncomplete =
        isVatUser &&
        addressesLoaded &&
        vatBillingMissingFields.length > 0;

    useEffect(() => {
        if (isVatUser) return;
        if (!storedTaxCode) return;

        setBillingForm((prev) => {
            const current = normalizeTaxCode(prev.taxCode);
            if (current === storedTaxCode) return prev;
            return { ...prev, taxCode: storedTaxCode };
        });
    }, [storedTaxCode, isVatUser]);

    function validateClient() {
        const e = {};

        if (!italyConfirmed) {
            e.shippingItalyConfirm = "Devi confermare che l’indirizzo di spedizione è in Italia";
        }

        if (!form.name.trim()) e.name = "Nome richiesto";
        if (!form.surname.trim()) e.surname = "Cognome richiesto";

        if (!form.phone.trim()) e.phone = "Telefono richiesto";
        else {
            const digits = form.phone.replace(/[^\d]/g, "");
            if (digits.length < 7 || digits.length > 15) e.phone = "Telefono non valido";
        }

        if (!form.address.trim()) e.address = "Indirizzo richiesto";
        if (!form.streetNumber.trim()) e.streetNumber = "N° civico richiesto";
        if (!form.city.trim()) e.city = "Città richiesta";

        const shippingProvince = normalizeProvince(
            form.province
        );

        if (!shippingProvince) {
            e.province = "Provincia richiesta";
        } else if (!/^[A-Z]{2}$/.test(shippingProvince)) {
            e.province =
                "Inserisci la sigla della provincia con 2 lettere";
        }

        if (!form.cap.trim()) e.cap = "CAP richiesto";
        else if (!/^\d{5}$/.test(form.cap.trim())) e.cap = "CAP non valido (5 cifre)";

        if (!isVatUser) {
            const tc = storedTaxCode || normalizeTaxCode(billingForm.taxCode);

            if (!tc) e.billingTaxCode = "Codice Fiscale richiesto";
            else if (!isValidCodiceFiscale(tc)) {
                e.billingTaxCode = "Codice Fiscale non valido";
            }

            if (!billingSameAsShipping) {
                if (!billingForm.name.trim()) e.billingName = "Nome richiesto";
                if (!billingForm.surname.trim()) e.billingSurname = "Cognome richiesto";
                if (!billingForm.address.trim()) e.billingAddress = "Indirizzo richiesto";
                if (!billingForm.streetNumber.trim()) e.billingStreetNumber = "N° civico richiesto";
                if (!billingForm.city.trim()) e.billingCity = "Città richiesta";

                const billingProvince = normalizeProvince(
                    billingForm.province
                );

                if (!billingProvince) {
                    e.billingProvince = "Provincia richiesta";
                } else if (!/^[A-Z]{2}$/.test(billingProvince)) {
                    e.billingProvince =
                        "Inserisci la sigla della provincia con 2 lettere";
                }

                if (!billingForm.cap.trim()) e.billingCap = "CAP richiesto";
                else if (!/^\d{5}$/.test(billingForm.cap.trim())) e.billingCap = "CAP non valido (5 cifre)";
            }
        }

        return e;
    }

    async function resolveOrderIdFromCreateOrderResponse(created) {
        const direct =
            created?._id ||
            created?.id ||
            created?.orderId ||
            created?.order?._id ||
            created?.order?.id;

        if (direct) return String(direct);

        const publicId = created?.publicId || created?.order?.publicId;
        if (!publicId) return null;

        const orders = await fetchMyOrders();
        const found = Array.isArray(orders)
            ? orders.find((o) => String(o.publicId) === String(publicId))
            : null;

        return found?._id ? String(found._id) : null;
    }

    async function createStripeCheckoutSession(orderId) {
        const oid = String(orderId || "").trim();
        if (!oid) throw new Error("orderId mancante");

        let res;
        try {
            res = await authFetch("/api/payments/stripe/checkout-session", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ orderId: oid }),
            });
        } catch (err) {
            if (err?.code === "SESSION_EXPIRED") {
                navigate("/shop/login?next=/shop/checkout", { replace: true });
                throw new Error("Sessione scaduta, rifai login");
            }
            throw err;
        }

        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.message || "Errore creazione sessione Stripe");
        if (!data?.url) throw new Error("Stripe non ha restituito la URL di checkout");
        return data.url;
    }

    async function startStripePayment(orderId) {
        setPaying(true);
        setSubmitError("");
        try {
            const url = await createStripeCheckoutSession(orderId);
            window.location.assign(url);
        } catch (err) {
            setSubmitError(err?.message || "Errore avvio pagamento");
            setPaying(false);
        }
    }

    function buildShippingPayload() {
        return {
            name: normalizeHumanText(form.name),
            surname: normalizeHumanText(form.surname),
            companyName: form.companyName.trim(),
            phone: form.phone.trim(),
            email: user?.email || "",
            address: form.address.trim(),
            streetNumber: form.streetNumber.trim(),
            city: normalizeHumanText(form.city),
            province: normalizeProvince(form.province),
            cap: form.cap.trim(),
            country: "IT",
        };
    }

    function buildPrivateBillingPayload() {
        const taxCode = storedTaxCode || normalizeTaxCode(billingForm.taxCode);

        if (billingSameAsShipping) {
            return {
                name: normalizeHumanText(form.name),
                surname: normalizeHumanText(form.surname),
                phone: form.phone.trim(),
                email: user?.email || "",
                taxCode,
                address: form.address.trim(),
                streetNumber: form.streetNumber.trim(),
                city: normalizeHumanText(form.city),
                province: normalizeProvince(form.province),
                cap: form.cap.trim(),
                country: "IT",
            };
        }

        return {
            name: normalizeHumanText(billingForm.name),
            surname: normalizeHumanText(billingForm.surname),
            phone: form.phone.trim(),
            email: user?.email || "",
            taxCode,
            address: billingForm.address.trim(),
            streetNumber: billingForm.streetNumber.trim(),
            city: normalizeHumanText(billingForm.city),
            province: normalizeProvince(
                billingForm.province
            ),
            cap: billingForm.cap.trim(),
            country: "IT",
        };
    }


    async function confirmOrderAndPay() {
        if (!quoteReady) {
            setSubmitError(
                quoteError ||
                "Il preventivo del carrello non è ancora valido. Torna al carrello e riprova."
            );
            return;
        }

        if (!cart.length) {

            setSubmitError("Il carrello è vuoto.");
            return;
        }

        const e = validateClient();

        if (addressMode === "saved" && selectedAddressId) {
            const next = { ...e };
            delete next.name;
            delete next.surname;
            delete next.address;
            delete next.streetNumber;
            delete next.city;
            delete next.cap;

            setFieldErrors(e);

            if (Object.keys(next).length) {
                setSubmitError("Controlla i campi evidenziati.");
                return;
            }
        } else {
            setFieldErrors(e);
            if (Object.keys(e).length) {
                setSubmitError("Controlla i campi evidenziati.");
                return;
            }
        }

        setSubmitting(true);
        setSubmitError("");

        try {
            const taxCode = isVatUser
                ? storedTaxCode
                : (storedTaxCode || normalizeTaxCode(billingForm.taxCode));

            if (isVatUser) {
                if (!taxCode) {
                    setSubmitError("Dati di fatturazione mancanti nel profilo. Aggiornali in Area utente.");
                    return;
                }
            } else {
                if (!taxCode) {
                    setFieldErrors((prev) => ({ ...prev, billingTaxCode: "Codice Fiscale richiesto" }));
                    setSubmitError("Controlla i campi evidenziati.");
                    return;
                }
                if (!isValidCodiceFiscale(taxCode)) {
                    setFieldErrors((prev) => ({ ...prev, billingTaxCode: "Codice Fiscale non valido" }));
                    setSubmitError("Controlla i campi evidenziati.");
                    return;
                }
            }

            const shippingPayload = buildShippingPayload();
            const billingPayload = !isVatUser ? buildPrivateBillingPayload() : null;

            let created;

            if (addressMode === "saved" && selectedAddressId) {
                await updateAddress(selectedAddressId, {
                    name: normalizeHumanText(form.name),
                    surname: normalizeHumanText(form.surname),
                    phone: form.phone.trim(),
                    address: form.address.trim(),
                    streetNumber: form.streetNumber.trim(),
                    city: normalizeHumanText(form.city),
                    province: normalizeProvince(form.province),
                    cap: form.cap.trim(),
                    email: user?.email || "",
                });

                created = await createOrder({
                    shippingAddressId: selectedAddressId,
                    taxCode,
                    note: orderNote,
                    ...(!isVatUser && billingPayload ? { billingAddress: billingPayload } : {}),
                });
            } else {
                if (saveToAddressBook) {
                    const saved = await createAddress({ label: addressLabel.trim(), ...shippingPayload });
                    created = await createOrder({
                        shippingAddressId: saved._id,
                        taxCode,
                        note: orderNote,
                        ...(!isVatUser && billingPayload ? { billingAddress: billingPayload } : {}),
                    });
                } else {
                    created = await createOrder({
                        shippingAddress: shippingPayload,
                        taxCode,
                        note: orderNote,
                        ...(!isVatUser && billingPayload ? { billingAddress: billingPayload } : {}),
                    });
                }
            }

            const orderId = await resolveOrderIdFromCreateOrderResponse(created);
            if (!orderId) {
                throw new Error("createOrder non ha restituito _id e non riesco a risalire all’ordine via publicId.");
            }

            await startStripePayment(orderId);
        } catch (err) {
            const ship = err?.details?.shippingAddress;
            if (ship && typeof ship === "object") {
                setFieldErrors((prev) => ({ ...prev, ...ship }));
                setSubmitError("Validazione backend: controlla i campi.");
            } else {
                setSubmitError(err?.message || "Errore creazione ordine");
            }
        } finally {
            setSubmitting(false);
        }
    }


    async function confirmOrderBankTransfer() {
        if (!quoteReady) {
            setSubmitError(
                quoteError ||
                "Il preventivo del carrello non è ancora valido. Torna al carrello e riprova."
            );
            return;
        }

        if (!cart.length) {

            setSubmitError("Il carrello è vuoto.");
            return;
        }

        const e = validateClient();

        if (addressMode === "saved" && selectedAddressId) {
            const next = { ...e };
            delete next.name;
            delete next.surname;
            delete next.address;
            delete next.streetNumber;
            delete next.city;
            delete next.cap;

            setFieldErrors(e);

            if (Object.keys(next).length) {
                setSubmitError("Controlla i campi evidenziati.");
                return;
            }
        } else {
            setFieldErrors(e);
            if (Object.keys(e).length) {
                setSubmitError("Controlla i campi evidenziati.");
                return;
            }
        }

        setSubmitting(true);
        setBanking(true);
        setSubmitError("");

        try {
            const taxCode = isVatUser
                ? storedTaxCode
                : (storedTaxCode || normalizeTaxCode(billingForm.taxCode));

            if (isVatUser && !taxCode) {
                setSubmitError("Dati di fatturazione mancanti nel profilo. Aggiornali in Area utente.");
                return;
            }

            if (!isVatUser) {
                if (!taxCode) {
                    setFieldErrors((prev) => ({ ...prev, billingTaxCode: "Codice Fiscale richiesto" }));
                    setSubmitError("Controlla i campi evidenziati.");
                    return;
                }
                if (!isValidCodiceFiscale(taxCode)) {
                    setFieldErrors((prev) => ({ ...prev, billingTaxCode: "Codice Fiscale non valido" }));
                    setSubmitError("Controlla i campi evidenziati.");
                    return;
                }
            }

            const shippingPayload = buildShippingPayload();
            const billingPayload = !isVatUser ? buildPrivateBillingPayload() : null;

            let created;

            if (addressMode === "saved" && selectedAddressId) {
                await updateAddress(selectedAddressId, {
                    name: normalizeHumanText(form.name),
                    surname: normalizeHumanText(form.surname),
                    phone: form.phone.trim(),
                    address: form.address.trim(),
                    streetNumber: form.streetNumber.trim(),
                    city: normalizeHumanText(form.city),
                    province: normalizeProvince(form.province),
                    cap: form.cap.trim(),
                    email: user?.email || "",
                });

                created = await createOrder({
                    shippingAddressId: selectedAddressId,
                    taxCode,
                    paymentMethod: "bank_transfer",
                    note: orderNote,
                    ...(!isVatUser && billingPayload ? { billingAddress: billingPayload } : {}),
                });
            } else {
                if (saveToAddressBook) {
                    const saved = await createAddress({ label: addressLabel.trim(), ...shippingPayload });
                    created = await createOrder({
                        shippingAddressId: saved._id,
                        taxCode,
                        paymentMethod: "bank_transfer",
                        note: orderNote,
                        ...(!isVatUser && billingPayload ? { billingAddress: billingPayload } : {}),
                    });
                } else {
                    created = await createOrder({
                        shippingAddress: shippingPayload,
                        taxCode,
                        paymentMethod: "bank_transfer",
                        note: orderNote,
                        ...(!isVatUser && billingPayload ? { billingAddress: billingPayload } : {}),
                    });
                }
            }

            const orderId = await resolveOrderIdFromCreateOrderResponse(created);
            if (!orderId) {
                throw new Error("createOrder non ha restituito _id e non riesco a risalire all’ordine via publicId.");
            }

            clearCart();
            navigate(`/shop/order-success/${encodeURIComponent(orderId)}?pay=bank`, { replace: true });
        } catch (err) {
            const ship = err?.details?.shippingAddress;
            if (ship && typeof ship === "object") {
                setFieldErrors((prev) => ({ ...prev, ...ship }));
                setSubmitError("Validazione backend: controlla i campi.");
            } else {
                setSubmitError(err?.message || "Errore creazione ordine");
            }
        } finally {
            setSubmitting(false);
            setBanking(false);
        }
    }

    if (loading) {
        return (
            <>
                <Seo
                    title="Checkout | Q•BEAUTY"
                    description="Checkout Q•BEAUTY."
                    canonical="/shop/checkout"
                    noindex
                />
                <BrandSpinner text="Sto preparando il checkout..." />
            </>
        );
    }

    if (!user) {
        return (
            <>
                <Seo
                    title="Checkout | Q•BEAUTY"
                    description="Checkout Q•BEAUTY."
                    canonical="/shop/checkout"
                    noindex
                />
                <BrandSpinner text="Ti porto alla pagina di accesso..." />
            </>
        );
    }

    const busy = submitting || paying || banking;

    return (
        <>
            <Seo
                title="Checkout | Q•BEAUTY"
                description="Completa il tuo ordine nello shop Q•BEAUTY."
                canonical="/shop/checkout"
                noindex
            />

            {/*<PopupSpedizioni /> */}

            <div className="container py-4 shop-checkout" style={{ maxWidth: 820 }}>
                <div className="d-flex justify-content-between align-items-center mb-3">
                    <h1 className="mb-0">Checkout</h1>
                    <Link to="/shop/cart" className="btn btn-outline-light shop-checkout-back-btn">
                        Torna al carrello
                    </Link>
                </div>

                <div className="row g-4">
                    {/* Colonna sinistra: form */}
                    <div className="col-12 col-lg-7">
                        <div className="card p-3">

                            {isVatUser ? (
                                <>
                                    <h5 className="mb-2">
                                        Dati di fatturazione
                                    </h5>

                                    {addressesLoading && !addressesLoaded ? (
                                        <div
                                            className="text-muted mb-3"
                                            style={{ fontSize: 13 }}
                                        >
                                            Verifico i dati di fatturazione...
                                        </div>
                                    ) : null}

                                    {isVatBillingIncomplete ? (
                                        <div
                                            className="alert alert-warning py-3 mb-3"
                                            role="alert"
                                        >
                                            <div className="fw-semibold mb-1">
                                                Dati di fatturazione incompleti
                                            </div>

                                            <div>
                                                Per procedere con l’ordine devi
                                                completare i dati della sede legale
                                                salvati nella tua Area utente.
                                            </div>

                                            <div className="mt-2">
                                                <strong>
                                                    {vatBillingMissingFields.length === 1
                                                        ? "Dato mancante:"
                                                        : "Dati mancanti:"}
                                                </strong>{" "}
                                                {vatBillingMissingFields.join(", ")}.
                                            </div>

                                            <div className="mt-2">
                                                Dopo aver salvato i dati,
                                                torna al checkout per completare l’ordine.
                                            </div>

                                            <Link
                                                to="/shop/login?next=/shop/checkout"
                                                className="btn btn-primary btn-sm mt-3"
                                            >
                                                Completa i dati di fatturazione
                                            </Link>
                                        </div>
                                    ) : null}

                                    {addressesLoaded &&
                                        !isVatBillingIncomplete &&
                                        vatBillingAddress ? (
                                        <div
                                            className="checkout-locked-note mb-3"
                                            role="status"
                                        >
                                            <strong>
                                                Dati di fatturazione P.IVA completi.
                                            </strong>
                                            <br />

                                            Sede legale:{" "}
                                            {vatBillingAddress.address}
                                            {vatBillingAddress.streetNumber
                                                ? `, ${vatBillingAddress.streetNumber}`
                                                : ""}
                                            ,{" "}
                                            {vatBillingAddress.cap}{" "}
                                            {vatBillingAddress.city}
                                            {vatBillingAddress.province
                                                ? ` (${vatBillingAddress.province})`
                                                : ""}
                                        </div>
                                    ) : null}

                                    <hr className="my-4" />
                                </>
                            ) : null}

                            <h5>Dati spedizione</h5>

                            <div className="mb-3">
                                <label className="form-label">Paese</label>
                                <input
                                    className="form-control"
                                    value="Italia"
                                    disabled
                                    readOnly
                                />
                            </div>

                            <div className="mb-3">
                                <div className="form-check">
                                    <input
                                        className={`form-check-input ${fieldErrors.shippingItalyConfirm ? "is-invalid" : ""}`}
                                        type="checkbox"
                                        id="shippingItalyConfirm"
                                        checked={italyConfirmed}
                                        onChange={(e) => {
                                            setItalyConfirmed(e.target.checked);
                                            setSubmitError("");
                                            setFieldErrors((prev) => {
                                                if (!prev.shippingItalyConfirm) return prev;
                                                const next = { ...prev };
                                                delete next.shippingItalyConfirm;
                                                return next;
                                            });
                                        }}
                                        disabled={busy}
                                    />
                                    <label className="form-check-label" htmlFor="shippingItalyConfirm">
                                        Spediamo solo in Italia. Confermo che questo indirizzo di spedizione si trova in Italia.
                                    </label>
                                </div>

                                {fieldErrors.shippingItalyConfirm ? (
                                    <div className="text-danger mt-1" style={{ fontSize: 13 }}>
                                        {fieldErrors.shippingItalyConfirm}
                                    </div>
                                ) : null}

                                <div className="text-muted mt-1" style={{ fontSize: 13 }}>
                                    Per spedizioni fuori dall’Italia, contatta l’assistenza.
                                </div>

                            </div>

                            <div className="mb-3">
                                <label className="form-label">Indirizzo di spedizione</label>

                                {addressesLoading ? (
                                    <div className="text-muted" style={{ fontSize: 13 }}>
                                        Carico indirizzi...
                                    </div>
                                ) : shippingAddresses.length > 0 ? (
                                    <>
                                        <div className="form-check">
                                            <input
                                                className="form-check-input"
                                                type="radio"
                                                id="addrSaved"
                                                checked={addressMode === "saved"}
                                                onChange={() => {
                                                    setAddressMode("saved");
                                                    const id =
                                                        selectedAddressId ||
                                                        (shippingAddresses[0]?._id ?? "");
                                                    if (id) handleSelectSaved(id);
                                                }}
                                                disabled={busy}
                                            />
                                            <label className="form-check-label" htmlFor="addrSaved">
                                                Usa un indirizzo salvato
                                            </label>
                                        </div>

                                        {addressMode === "saved" && (
                                            <>
                                                <select
                                                    className="form-select mt-2"
                                                    value={selectedAddressId}
                                                    onChange={(e) => handleSelectSaved(e.target.value)}
                                                    disabled={busy}
                                                >
                                                    {shippingAddresses.map((a) => {
                                                        const civic = a.streetNumber ? `, ${a.streetNumber}` : "";
                                                        return (
                                                            <option key={a._id} value={a._id}>
                                                                {a.address}{civic}, {a.city} ({a.cap})
                                                            </option>
                                                        );
                                                    })}

                                                </select>

                                                <div className="text-muted mt-2" style={{ fontSize: 13 }}>
                                                    Dati compilati automaticamente dall’indirizzo salvato.
                                                </div>
                                            </>

                                        )}

                                        <div className="form-check mt-2">
                                            <input
                                                className="form-check-input"
                                                type="radio"
                                                id="addrNew"
                                                checked={addressMode === "new"}
                                                onChange={switchToNew}
                                                disabled={busy}
                                            />
                                            <label className="form-check-label" htmlFor="addrNew">
                                                Inserisci un nuovo indirizzo
                                            </label>
                                        </div>
                                    </>
                                ) : (
                                    <div className="text-muted" style={{ fontSize: 13 }}>
                                        Nessun indirizzo salvato. Inserisci un nuovo indirizzo qui sotto.
                                    </div>
                                )}
                            </div>

                            {addressMode === "new" && (
                                <div className="mb-3">
                                    <div className="form-check">
                                        <input
                                            className="form-check-input"
                                            type="checkbox"
                                            id="saveAddr"
                                            checked={saveToAddressBook}
                                            onChange={(e) => setSaveToAddressBook(e.target.checked)}
                                            disabled={busy}
                                        />
                                        <label className="form-check-label" htmlFor="saveAddr">
                                            Salva questo indirizzo per i prossimi acquisti
                                        </label>
                                    </div>
                                </div>
                            )}

                            {submitError && (
                                <div className="alert alert-danger py-2" role="alert">
                                    {submitError}
                                </div>
                            )}

                            {addressMode === "saved" && selectedAddressId ? (
                                <div className="checkout-locked-note mb-3" role="status">
                                    Stai usando un indirizzo salvato. Puoi modificare il <strong>telefono</strong> e la <strong>provincia</strong>.
                                    Per cambiare gli altri dati seleziona <strong>“Inserisci un nuovo indirizzo”</strong>.
                                </div>
                            ) : null}

                            <div className={`row g-2 ${addressMode === "saved" && selectedAddressId ? "checkout-fields-locked" : ""}`}>
                                <div className="col-12 col-md-6">
                                    <label className="form-label">Nome</label>
                                    <input
                                        className={`form-control ${fieldErrors.name ? "is-invalid" : ""}`}
                                        name="name"
                                        value={form.name}
                                        onChange={onChange}
                                        onBlur={(e) =>
                                            setForm((prev) => ({
                                                ...prev,
                                                name: normalizeHumanText(e.target.value),
                                            }))
                                        }
                                        disabled={busy || (addressMode === "saved" && selectedAddressId)}
                                    />
                                    {fieldErrors.name && <div className="invalid-feedback">{fieldErrors.name}</div>}
                                </div>

                                <div className="col-12 col-md-6">
                                    <label className="form-label">Cognome</label>
                                    <input
                                        className={`form-control ${fieldErrors.surname ? "is-invalid" : ""}`}
                                        name="surname"
                                        value={form.surname}
                                        onChange={onChange}
                                        onBlur={(e) =>
                                            setForm((prev) => ({
                                                ...prev,
                                                surname: normalizeHumanText(e.target.value),
                                            }))
                                        }
                                        disabled={busy || (addressMode === "saved" && selectedAddressId)}
                                    />
                                    {fieldErrors.surname && <div className="invalid-feedback">{fieldErrors.surname}</div>}
                                </div>

                                <div className="col-12">
                                    <label className="form-label">Azienda / Ragione sociale <span className="text-muted">(facoltativo)</span></label>
                                    <input
                                        className="form-control"
                                        name="companyName"
                                        value={form.companyName}
                                        onChange={onChange}
                                        disabled={busy || (addressMode === "saved" && selectedAddressId)}
                                    />
                                </div>

                                <div className="col-12">
                                    <label className="form-label">Telefono</label>
                                    <input
                                        className={`form-control ${fieldErrors.phone ? "is-invalid" : ""}`}
                                        name="phone"
                                        value={form.phone}
                                        onChange={onChange}
                                        disabled={busy}
                                    />
                                    {fieldErrors.phone && <div className="invalid-feedback">{fieldErrors.phone}</div>}
                                </div>

                                <div className="col-12">
                                    <label className="form-label">Indirizzo</label>
                                    <input
                                        className={`form-control ${fieldErrors.address ? "is-invalid" : ""}`}
                                        name="address"
                                        value={form.address}
                                        onChange={onChange}
                                        disabled={busy || (addressMode === "saved" && selectedAddressId)}
                                    />
                                    {fieldErrors.address && <div className="invalid-feedback">{fieldErrors.address}</div>}
                                </div>

                                <div className="col-12 col-md-2">
                                    <label className="form-label">N° civico</label>

                                    <input
                                        className={`form-control ${fieldErrors.streetNumber
                                            ? "is-invalid"
                                            : ""
                                            }`}
                                        name="streetNumber"
                                        value={form.streetNumber}
                                        onChange={onChange}
                                        disabled={
                                            busy ||
                                            (
                                                addressMode === "saved" &&
                                                selectedAddressId
                                            )
                                        }
                                    />

                                    {fieldErrors.streetNumber ? (
                                        <div className="invalid-feedback">
                                            {fieldErrors.streetNumber}
                                        </div>
                                    ) : null}
                                </div>

                                <div className="col-12 col-md-5">
                                    <label className="form-label">Città</label>

                                    <input
                                        className={`form-control ${fieldErrors.city ? "is-invalid" : ""
                                            }`}
                                        name="city"
                                        value={form.city}
                                        onChange={onChange}
                                        onBlur={(e) =>
                                            setForm((prev) => ({
                                                ...prev,
                                                city: normalizeHumanText(
                                                    e.target.value
                                                ),
                                            }))
                                        }
                                        disabled={
                                            busy ||
                                            (
                                                addressMode === "saved" &&
                                                selectedAddressId
                                            )
                                        }
                                    />

                                    {fieldErrors.city ? (
                                        <div className="invalid-feedback">
                                            {fieldErrors.city}
                                        </div>
                                    ) : null}
                                </div>

                                <div className="col-12 col-md-2">
                                    <label className="form-label">Provincia</label>

                                    <input
                                        className={`form-control ${fieldErrors.province
                                            ? "is-invalid"
                                            : ""
                                            }`}
                                        name="province"
                                        value={form.province}
                                        onChange={onChange}
                                        maxLength={2}
                                        autoCapitalize="characters"
                                        autoCorrect="off"
                                        spellCheck={false}
                                        disabled={busy}
                                    />

                                    {fieldErrors.province ? (
                                        <div className="invalid-feedback">
                                            {fieldErrors.province}
                                        </div>
                                    ) : null}
                                </div>

                                <div className="col-12 col-md-3">
                                    <label className="form-label">CAP</label>

                                    <input
                                        className={`form-control ${fieldErrors.cap ? "is-invalid" : ""
                                            }`}
                                        name="cap"
                                        value={form.cap}
                                        onChange={onChange}
                                        inputMode="numeric"
                                        maxLength={5}
                                        disabled={
                                            busy ||
                                            (
                                                addressMode === "saved" &&
                                                selectedAddressId
                                            )
                                        }
                                    />

                                    {fieldErrors.cap ? (
                                        <div className="invalid-feedback">
                                            {fieldErrors.cap}
                                        </div>
                                    ) : null}
                                </div>
                            </div>

                            {!isVatUser ? (
                                <>
                                    <hr className="my-4" />

                                    <h5 className="mb-2">Dati di fatturazione</h5>

                                    <div className="mb-3">
                                        <label className="form-label">Paese</label>
                                        <input
                                            className="form-control"
                                            value="Italia"
                                            disabled
                                            readOnly
                                        />
                                    </div>

                                    <div className="form-check mb-3">
                                        <input
                                            className="form-check-input"
                                            type="checkbox"
                                            id="billingSameAsShipping"
                                            checked={billingSameAsShipping}
                                            onChange={(e) => onToggleBillingSameAsShipping(e.target.checked)}
                                            disabled={busy}
                                        />
                                        <label className="form-check-label" htmlFor="billingSameAsShipping">
                                            Confermo che i dati di fatturazione sono uguali a quelli di spedizione
                                        </label>
                                    </div>

                                    {billingSameAsShipping ? (
                                        <div className="text-muted mb-3" style={{ fontSize: 13 }}>
                                            Nome, cognome e indirizzo di fatturazione verranno presi dai dati di spedizione.
                                            Inserisci comunque il Codice Fiscale dell’intestatario.
                                        </div>
                                    ) : null}

                                    <div className="row g-2">
                                        {!billingSameAsShipping ? (
                                            <>
                                                <div className="col-12 col-md-6">
                                                    <label className="form-label">Nome intestatario</label>
                                                    <input
                                                        className={`form-control ${fieldErrors.billingName ? "is-invalid" : ""}`}
                                                        name="name"
                                                        value={billingForm.name}
                                                        onChange={onBillingChange}
                                                        onBlur={(e) =>
                                                            setBillingForm((prev) => ({
                                                                ...prev,
                                                                name: normalizeHumanText(e.target.value),
                                                            }))
                                                        }
                                                        disabled={busy}
                                                    />
                                                    {fieldErrors.billingName && <div className="invalid-feedback">{fieldErrors.billingName}</div>}
                                                </div>

                                                <div className="col-12 col-md-6">
                                                    <label className="form-label">Cognome intestatario</label>
                                                    <input
                                                        className={`form-control ${fieldErrors.billingSurname ? "is-invalid" : ""}`}
                                                        name="surname"
                                                        value={billingForm.surname}
                                                        onChange={onBillingChange}
                                                        onBlur={(e) =>
                                                            setBillingForm((prev) => ({
                                                                ...prev,
                                                                surname: normalizeHumanText(e.target.value),
                                                            }))
                                                        }
                                                        disabled={busy}
                                                    />
                                                    {fieldErrors.billingSurname && <div className="invalid-feedback">{fieldErrors.billingSurname}</div>}
                                                </div>
                                            </>
                                        ) : null}

                                        <div className="col-12">
                                            <label className="form-label">Codice Fiscale</label>
                                            <input
                                                className={`form-control ${fieldErrors.billingTaxCode ? "is-invalid" : ""}`}
                                                name="taxCode"
                                                value={billingForm.taxCode}
                                                onChange={onBillingChange}
                                                disabled={busy || Boolean(storedTaxCode)}
                                                placeholder="Es. RSSMRA80A01H501U"
                                                autoCapitalize="characters"
                                                autoCorrect="off"
                                                spellCheck={false}
                                                inputMode="text"
                                            />
                                            {fieldErrors.billingTaxCode && <div className="invalid-feedback">{fieldErrors.billingTaxCode}</div>}
                                            {!fieldErrors.billingTaxCode ? (
                                                storedTaxCode ? (
                                                    <div className="form-text">Codice fiscale già salvato nel profilo: lo useremo automaticamente.</div>
                                                ) : (
                                                    <div className="form-text">16 caratteri.</div>
                                                )
                                            ) : null}
                                        </div>

                                        {!billingSameAsShipping ? (
                                            <>
                                                <div className="col-12">
                                                    <label className="form-label">Indirizzo di fatturazione</label>
                                                    <input
                                                        className={`form-control ${fieldErrors.billingAddress ? "is-invalid" : ""}`}
                                                        name="address"
                                                        value={billingForm.address}
                                                        onChange={onBillingChange}
                                                        disabled={busy}
                                                    />
                                                    {fieldErrors.billingAddress && <div className="invalid-feedback">{fieldErrors.billingAddress}</div>}
                                                </div>

                                                <div className="col-12 col-md-2">
                                                    <label className="form-label">N° civico</label>

                                                    <input
                                                        className={`form-control ${fieldErrors.billingStreetNumber
                                                            ? "is-invalid"
                                                            : ""
                                                            }`}
                                                        name="streetNumber"
                                                        value={billingForm.streetNumber}
                                                        onChange={onBillingChange}
                                                        disabled={busy}
                                                    />

                                                    {fieldErrors.billingStreetNumber ? (
                                                        <div className="invalid-feedback">
                                                            {fieldErrors.billingStreetNumber}
                                                        </div>
                                                    ) : null}
                                                </div>

                                                <div className="col-12 col-md-5">
                                                    <label className="form-label">Città</label>

                                                    <input
                                                        className={`form-control ${fieldErrors.billingCity
                                                            ? "is-invalid"
                                                            : ""
                                                            }`}
                                                        name="city"
                                                        value={billingForm.city}
                                                        onChange={onBillingChange}
                                                        onBlur={(e) =>
                                                            setBillingForm((prev) => ({
                                                                ...prev,
                                                                city: normalizeHumanText(
                                                                    e.target.value
                                                                ),
                                                            }))
                                                        }
                                                        disabled={busy}
                                                    />

                                                    {fieldErrors.billingCity ? (
                                                        <div className="invalid-feedback">
                                                            {fieldErrors.billingCity}
                                                        </div>
                                                    ) : null}
                                                </div>

                                                <div className="col-12 col-md-2">
                                                    <label className="form-label">Provincia</label>

                                                    <input
                                                        className={`form-control ${fieldErrors.billingProvince
                                                            ? "is-invalid"
                                                            : ""
                                                            }`}
                                                        name="province"
                                                        value={billingForm.province}
                                                        onChange={onBillingChange}
                                                        maxLength={2}
                                                        autoCapitalize="characters"
                                                        autoCorrect="off"
                                                        spellCheck={false}
                                                        disabled={busy}
                                                    />

                                                    {fieldErrors.billingProvince ? (
                                                        <div className="invalid-feedback">
                                                            {fieldErrors.billingProvince}
                                                        </div>
                                                    ) : null}
                                                </div>

                                                <div className="col-12 col-md-3">
                                                    <label className="form-label">CAP</label>

                                                    <input
                                                        className={`form-control ${fieldErrors.billingCap
                                                            ? "is-invalid"
                                                            : ""
                                                            }`}
                                                        name="cap"
                                                        value={billingForm.cap}
                                                        onChange={onBillingChange}
                                                        inputMode="numeric"
                                                        maxLength={5}
                                                        disabled={busy}
                                                    />

                                                    {fieldErrors.billingCap ? (
                                                        <div className="invalid-feedback">
                                                            {fieldErrors.billingCap}
                                                        </div>
                                                    ) : null}
                                                </div>
                                            </>
                                        ) : null}
                                    </div>
                                </>
                            ) : null}

                        </div>
                    </div>

                    {/* Colonna destra: riepilogo */}
                    <div className="col-12 col-lg-5">
                        <div className="card p-3">
                            <h5>Riepilogo</h5>

                            {paymentNotice && (
                                <div className="alert alert-warning py-2 mb-2">
                                    {paymentNotice}
                                    {retryOrderId ? (
                                        <div className="mt-2 d-flex gap-2">
                                            <button
                                                className="btn btn-outline-light btn-sm"
                                                onClick={() => startStripePayment(retryOrderId)}
                                                disabled={busy}
                                            >
                                                {paying ? "Apro Stripe..." : "Riprova pagamento"}
                                            </button>
                                            <Link className="btn btn-outline-light btn-sm" to="/shop/orders">
                                                Vai ai miei ordini
                                            </Link>
                                        </div>
                                    ) : null}
                                </div>
                            )}

                            {quoteLoading && <div className="alert alert-secondary py-2 mb-2">Calcolo sconto...</div>}
                            {quoteError && <div className="alert alert-warning py-2 mb-2">{quoteError}</div>}

                            <div className="mt-2" style={{ fontSize: 14 }}>

                                {cart.map((p) => {
                                    const quoteItem = quoteItems.find(
                                        (item) =>
                                            String(item?.productRef || "") === String(p.id) &&
                                            Number(item?.qty) === Number(p.qty)
                                    );

                                    const backendLineCents = quoteItem?.lineTotalCents;

                                    const lineTotalCents =
                                        quoteReady &&
                                            backendLineCents != null &&
                                            Number.isFinite(Number(backendLineCents))
                                            ? Number(backendLineCents)
                                            : toCents(p.price) * p.qty;

                                    return (
                                        <div key={p.id} className="d-flex justify-content-between">
                                            <span>
                                                {p.name} × {p.qty}
                                            </span>
                                            <span>{formatEURFromCents(lineTotalCents)}</span>
                                        </div>
                                    );
                                })}

                            </div>

                            <hr />

                            {(() => {
                                const subtotalCents = Number(quote?.subtotalCents) || 0;
                                const discountCents = Number(quote?.discountCents) || 0;
                                const discountedTotalCents = Math.max(0, subtotalCents - discountCents);


                                const shippingCents =
                                    quote?.shippingCents == null || quote?.shippingCents === ""
                                        ? null
                                        : Number.isFinite(Number(quote.shippingCents)) &&
                                            Number(quote.shippingCents) >= 0
                                            ? Number(quote.shippingCents)
                                            : null;


                                const freeShippingThresholdCents = Number.isFinite(Number(quote?.freeShippingThresholdCents))
                                    ? Number(quote.freeShippingThresholdCents)
                                    : 0;

                                const totalCents =
                                    quote?.totalCents != null &&
                                        Number.isFinite(Number(quote.totalCents))
                                        ? Number(quote.totalCents)
                                        : shippingCents != null
                                            ? discountedTotalCents + shippingCents
                                            : null;


                                const remainingCents =
                                    shippingCents > 0 && freeShippingThresholdCents > 0
                                        ? Math.max(0, freeShippingThresholdCents - discountedTotalCents)
                                        : 0;

                                return (
                                    <>
                                        <div className="d-flex justify-content-between">
                                            <span>Subtotale prodotti</span>
                                            <strong>{formatEURFromCents(subtotalCents)}</strong>
                                        </div>

                                        <div className="d-flex justify-content-between mt-2">
                                            <span>Sconto{quote?.discountLabel ? ` (${quote.discountLabel})` : ""}</span>
                                            <strong>{discountCents > 0 ? `- ${formatEURFromCents(discountCents)}` : "—"}</strong>
                                        </div>

                                        <div className="d-flex justify-content-between mt-2">
                                            <span>Totale dopo sconto</span>
                                            <strong>{formatEURFromCents(discountedTotalCents)}</strong>
                                        </div>

                                        <div className="d-flex justify-content-between mt-2">
                                            <span>Spedizione</span>

                                            <strong>
                                                {shippingCents == null
                                                    ? "Da calcolare"
                                                    : shippingCents === 0
                                                        ? "Gratis"
                                                        : formatEURFromCents(shippingCents)}
                                            </strong>

                                        </div>

                                        {shippingCents > 0 && remainingCents > 0 ? (
                                            <div className="mt-1 text-warning" style={{ fontSize: 13 }}>
                                                Ti mancano <strong>{formatEURFromCents(remainingCents)}</strong> per ottenere la spedizione gratuita.
                                            </div>
                                        ) : shippingCents === 0 && totalCents > 0 ? (
                                            <div className="mt-1 text-success" style={{ fontSize: 13 }}>
                                                Spedizione gratuita ✅
                                            </div>
                                        ) : null}

                                        <hr />

                                        <div className="d-flex justify-content-between">

                                            <span>Totale ordine</span>
                                            <strong>
                                                {shippingCents == null || totalCents == null
                                                    ? "In attesa del calcolo spedizione"
                                                    : formatEURFromCents(totalCents)}
                                            </strong>

                                        </div>
                                    </>
                                );
                            })()}

                            <div className="mt-3 mb-2 text-center">
                                <Link
                                    to="/spedizioni-resi?from=checkout"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                        color: "#debe68",
                                        fontSize: 13,
                                        textDecoration: "underline",
                                        textUnderlineOffset: 3,
                                    }}
                                >
                                    Spedizioni, resi e diritto di recesso
                                </Link>
                            </div>

                            <button className="btn btn-primary mt-3" onClick={confirmOrderAndPay}

                                disabled={
                                    !quoteReady ||
                                    busy ||
                                    addressesLoading ||
                                    (isVatUser && !addressesLoaded) ||
                                    isVatBillingIncomplete
                                }

                            >
                                {submitting ? "Creo ordine..." : paying ? "Apro Stripe..." : "Conferma e paga"}
                            </button>

                            <button
                                type="button"
                                className="btn btn-outline-light mt-2 w-100"
                                onClick={confirmOrderBankTransfer}

                                disabled={
                                    !quoteReady ||
                                    busy ||
                                    addressesLoading ||
                                    (isVatUser && !addressesLoaded) ||
                                    isVatBillingIncomplete
                                }

                            >
                                {banking ? "Creo l’ordine..." : "Paga con bonifico"}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </>
    );
}
