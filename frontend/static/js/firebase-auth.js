const FIREBASE_SDK_VERSION = window.HC_FIREBASE_SDK_VERSION || "10.12.5";
let firebaseApp = null;
let firebaseAuth = null;
let firebaseSdkPromise = null;
let firebaseInitPromise = null;

function loadScript(src) {
    return new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = src;
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error(`No se pudo cargar ${src}`));
        document.head.appendChild(script);
    });
}

function ensureFirebaseSdk() {
    if (window.firebase && window.firebase.initializeApp) return Promise.resolve();
    if (firebaseSdkPromise) return firebaseSdkPromise;

    firebaseSdkPromise = (async () => {
        const base = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;
        await loadScript(`${base}/firebase-app.js`);
        await loadScript(`${base}/firebase-auth.js`);
    })();

    return firebaseSdkPromise;
}

function resolveFirebaseConfig(config) {
    const firebase = config && config.firebase;
    if (!firebase) return null;
    const publicConfig = firebase.public || firebase;
    if (!publicConfig || !publicConfig.apiKey || !publicConfig.projectId) return null;
    return publicConfig;
}

function callApplyAuthUser(user) {
    if (typeof window.applyAuthUser === "function") window.applyAuthUser(user);
}

function callApplyGuest() {
    if (typeof window.applyGuest === "function") window.applyGuest();
}

async function refreshFromSessionCookie() {
    try {
        const response = await fetch("/auth/me", { credentials: "include" });
        if (response.ok) callApplyAuthUser(await response.json());
        else callApplyGuest();
    } catch (error) {
        callApplyGuest();
    }
}

async function syncFirebaseUser(user) {
    if (!user || !firebaseAuth) return;

    try {
        const token = await user.getIdToken();
        const response = await fetch("/auth/firebase-verify", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            credentials: "include",
        });

        if (!response.ok) {
            if (response.status === 401 || response.status === 403) {
                await firebaseAuth.signOut();
                callApplyGuest();
            }
            return;
        }

        callApplyAuthUser(await response.json());
    } catch (error) {
        console.error("Error sincronizando Firebase:", error);
    }
}

function handleFirebaseUser(user) {
    if (user) syncFirebaseUser(user);
    else refreshFromSessionCookie();
}

async function bootstrapFirebaseSession() {
    if (!firebaseAuth) return;

    if (firebaseAuth.currentUser) {
        await syncFirebaseUser(firebaseAuth.currentUser);
        return;
    }

    try {
        const response = await fetch("/auth/firebase-custom-token", { credentials: "include" });
        if (!response.ok) {
            await refreshFromSessionCookie();
            return;
        }

        const data = await response.json();
        if (!data || !data.customToken) {
            await refreshFromSessionCookie();
            return;
        }

        await firebaseAuth.signInWithCustomToken(data.customToken);
    } catch (error) {
        await refreshFromSessionCookie();
    }
}

async function initFirebaseAuth() {
    let config;
    try {
        const response = await fetch(CONFIG_API_URL, { cache: "no-store" });
        if (!response.ok) return;
        config = await response.json();
    } catch (error) {
        console.warn("No se pudo leer la configuración pública; Firebase no se inicializa.", error);
        return;
    }

    const publicConfig = resolveFirebaseConfig(config);
    if (!publicConfig) {
        window.horsFirebaseEnabled = false;
        return;
    }

    try {
        await ensureFirebaseSdk();
        firebaseApp = firebase.initializeApp(publicConfig, "hors-categorie");
        firebaseAuth = firebase.auth(firebaseApp);
        window.horsFirebaseEnabled = true;
        firebaseAuth.onAuthStateChanged(handleFirebaseUser);
    } catch (error) {
        console.warn("Firebase no está disponible; se usa la sesión del servidor.", error);
        window.horsFirebaseEnabled = false;
        firebaseAuth = null;
        return;
    }

    try {
        await bootstrapFirebaseSession();
    } catch (error) {
        console.warn("No se pudo restaurar la sesión de Firebase:", error);
        await refreshFromSessionCookie();
    }
}

window.horsFirebaseSignOut = async function () {
    if (!firebaseAuth) return;
    try {
        await firebaseAuth.signOut();
    } catch (error) {
        console.warn("No se pudo cerrar la sesión de Firebase:", error);
    }
};

function startFirebaseAuth() {
    if (firebaseInitPromise) return firebaseInitPromise;
    firebaseInitPromise = initFirebaseAuth();
    return firebaseInitPromise;
}

window.addEventListener("hors-categorie:mounted", startFirebaseAuth);

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startFirebaseAuth, { once: true });
} else {
    startFirebaseAuth();
}