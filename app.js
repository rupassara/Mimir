import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm";

// ==========================================
// Supabase Configuration
// ==========================================
const SUPABASE_URL = "https://ufdikjpxffpbolldssox.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_PgFUv2L7pyXih60OdbgLdQ_HTQSP7T0";

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ==========================================
// Field Mapping Helpers (app camelCase <-> Supabase snake_case)fhfhfhhff
// ==========================================
function dbToBook(row) {
    return {
        id: row.id,
        name: row.name || '',
        sinhalaName: row.sinhala_name || '',
        author: row.author || '',
        authorSinhala: row.author_sinhala || '',
        translator: row.translator || '',
        translatorSinhala: row.translator_sinhala || '',
        language: row.language || '',
        category: row.category || '',
        tags: row.tags ? (Array.isArray(row.tags) ? row.tags : []) : []
    };
}

function bookToDb(book) {
    return {
        id: book.id,
        name: book.name || '',
        sinhala_name: book.sinhalaName || '',
        author: book.author || '',
        author_sinhala: book.authorSinhala || '',
        translator: book.translator || '',
        translator_sinhala: book.translatorSinhala || '',
        language: book.language || '',
        category: book.category || '',
        tags: book.tags || []
    };
}

function dbToLending(row) {
    if (!row) return null;
    return {
        id: row.id,
        borrower: row.borrower || '',
        lendDate: row.lendDate || row.lend_date || row.lenddate || '',
        status: (row.status || 'lent').toLowerCase(),
        returnDate: row.returnDate || row.return_date || row.returndate || '',
        books: Array.isArray(row.books) ? row.books : (typeof row.books === 'string' ? JSON.parse(row.books || '[]') : []),
        created_at: row.created_at || row.createdAt || ''
    };
}

// ==========================================
// State Management
// ==========================================
let books = [];
let filteredBooks = [];
let currentPage = 1;
let currentTags = [];
let isEditing = false;
let suppressNextAddTabReset = false;
let isBookFormDirty = false;
let currentUser = null;
let wishlist = [];
let PAGE_SIZE = 24;
let viewMode = 'both'; // both, eng, sin
let lendings = [];
let lendingSelectedBooks = []; // Temporary storage for lending form
let isLoadingData = true; // Flag to show loading state while fetching

// Load data from Supabase, fall back to localStorage
async function initData() {
    try {
        const { count: dbCount } = await supabase.from('books').select('*', { count: 'exact', head: true });
        console.log(`Supabase reporting total: ${dbCount} books.`);

        let allData = [];
        let fetchedCount = 0;
        const pageSize = 500; // Safer chunking
        let keepFetching = true;

        while (keepFetching) {
            console.log(`Fetching books range: ${fetchedCount} to ${fetchedCount + pageSize - 1}`);
            const { data, error } = await supabase
                .from('books')
                .select('*')
                .order('id', { ascending: false })
                .range(fetchedCount, fetchedCount + pageSize - 1);

            if (error) {
                console.error("Supabase range error:", error);
                throw error;
            }

            if (data && data.length > 0) {
                allData = allData.concat(data);
                fetchedCount += data.length;
                console.log(`Chunk fetched: ${data.length} books. Total so far: ${allData.length}`);
                if (data.length < pageSize) keepFetching = false; // Reached the end
            } else {
                keepFetching = false;
            }
        }
        console.log(`Finished fetching. Total books: ${allData.length}`);

        if (allData.length > 0) {
            books = allData.map(dbToBook);
            saveToLocalStorage();
        } else {
            const localBooks = loadFromLocalStorage();
            if (localBooks && localBooks.length > 0) {
                books = localBooks;
                console.log(`Loaded ${books.length} books from localStorage (Supabase was empty).`);
            } else {
                books = [];
            }
        }
    } catch (error) {
        console.error("Supabase connection error:", error);
        const localBooks = loadFromLocalStorage();
        if (localBooks && localBooks.length > 0) {
            books = localBooks;
            console.log(`Loaded ${books.length} books from localStorage (Supabase unavailable).`);
        } else {
            books = [];
            showToast("Failed to connect to database.");
        }
    }

    books = (books || []).filter(b => b !== null && b !== undefined);
    filteredBooks = [...books];

    await initLendings();
}

// --- localStorage helpers ---
function saveToLocalStorage() {
    try {
        const cleanBooks = books.filter(b => b !== null && b !== undefined);
        localStorage.setItem('mimir_books_backup', JSON.stringify(cleanBooks));
    } catch (e) {
        console.warn('localStorage save failed (storage full?):', e);
    }
}

function loadFromLocalStorage() {
    try {
        const raw = localStorage.getItem('mimir_books_backup');
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        return null;
    } catch (e) {
        console.warn('localStorage load failed:', e);
        return null;
    }
}

// --- localStorage lendings helpers ---
function saveLendingsToLocalStorage() {
    try {
        localStorage.setItem('mimir_lendings_backup', JSON.stringify(lendings));
    } catch (e) {
        console.warn('Lendings localStorage backup failed:', e);
    }
}

function loadLendingsFromLocalStorage() {
    try {
        const raw = localStorage.getItem('mimir_lendings_backup');
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed.map(dbToLending).filter(Boolean);
        return null;
    } catch (e) {
        console.warn('Lendings localStorage load failed:', e);
        return null;
    }
}

async function initLendings() {
    try {
        let allData = [];
        let fetchedCount = 0;
        const pageSize = 500;
        let keepFetching = true;

        while (keepFetching) {
            let query = supabase.from('lendings').select('*');
            try {
                query = query.order('created_at', { ascending: false });
            } catch (e) {}

            const { data, error } = await query.range(fetchedCount, fetchedCount + pageSize - 1);

            if (error) {
                console.error("Lendings fetch error:", error);
                throw error;
            }

            if (data && data.length > 0) {
                allData = allData.concat(data);
                fetchedCount += data.length;
                if (data.length < pageSize) keepFetching = false;
            } else {
                keepFetching = false;
            }
        }
        lendings = allData.map(dbToLending).filter(Boolean);
        saveLendingsToLocalStorage();
        console.log(`Loaded ${lendings.length} lending records.`);
    } catch (error) {
        console.error("Error loading lendings:", error);
        const localLendings = loadLendingsFromLocalStorage();
        if (localLendings && localLendings.length > 0) {
            lendings = localLendings;
            console.log(`Loaded ${lendings.length} lending records from localStorage.`);
        } else {
            lendings = [];
        }
    }
}

async function saveLending(lendingRecord) {
    if (!currentUser) {
        showToast("Please login to record lending.");
        if (typeof toggleLoginModal === 'function') toggleLoginModal(true);
        return false;
    }
    try {
        const record = {
            id: crypto.randomUUID(),
            borrower: lendingRecord.borrower,
            lendDate: lendingRecord.lendDate,
            status: (lendingRecord.status || 'lent').toLowerCase(),
            returnDate: lendingRecord.returnDate || null,
            books: lendingRecord.books,
            created_at: new Date().toISOString()
        };

        // Attempt insert. If column error occurs (due to snake_case vs camelCase schema), retry with snake_case
        let { error } = await supabase.from('lendings').insert(record);
        if (error && (error.message?.includes('column') || error.code === '42703')) {
            const snakeRecord = {
                id: record.id,
                borrower: record.borrower,
                lend_date: record.lendDate,
                status: record.status,
                return_date: record.returnDate,
                books: record.books,
                created_at: record.created_at
            };
            const retry = await supabase.from('lendings').insert(snakeRecord);
            if (retry.error) throw retry.error;
        } else if (error) {
            throw error;
        }

        lendings.push(record);
        saveLendingsToLocalStorage();
        logActivity('lend:create', `Lent ${record.books.length} book(s) to "${record.borrower}"`);
        showToast("Lending record saved!");
        return true;
    } catch (error) {
        console.error("Error saving lending:", error);
        showToast("Failed to save lending record: " + (error.message || "Unknown error"));
        return false;
    }
}

async function markReturned(lendId, bookId = null) {
    if (!currentUser) {
        showToast("Login required to mark as returned.");
        if (typeof toggleLoginModal === 'function') toggleLoginModal(true);
        return;
    }
    const lending = lendings.find(l => String(l.id) === String(lendId));
    if (!lending) return;

    // Snapshot before mutating so we can roll back if DB update fails
    const prevSnapshot = JSON.parse(JSON.stringify(lending));
    try {
        const todayStr = new Date().toISOString().split('T')[0];

        if (bookId !== null && bookId !== undefined) {
            const book = lending.books.find(b => String(b.id) === String(bookId));
            if (book) {
                book.returned = true;
                book.returnDate = todayStr;
            }
            const allReturned = lending.books.every(b => b.returned);
            if (allReturned) {
                lending.status = 'returned';
                lending.returnDate = todayStr;
            }
        } else {
            lending.status = 'returned';
            lending.returnDate = todayStr;
            lending.books.forEach(b => {
                b.returned = true;
                if (!b.returnDate) b.returnDate = todayStr;
            });
        }

        // Try update with camelCase, fallback to snake_case if column error
        let updatePayload = {
            books: lending.books,
            status: lending.status,
            returnDate: lending.returnDate || null
        };
        let { error } = await supabase.from('lendings').update(updatePayload).eq('id', lendId);
        if (error && (error.message?.includes('column') || error.code === '42703' || error.code === 'PGRST204')) {
            updatePayload = {
                books: lending.books,
                status: lending.status,
                return_date: lending.returnDate || null
            };
            const retry = await supabase.from('lendings').update(updatePayload).eq('id', lendId);
            if (retry.error) throw retry.error;
        } else if (error) {
            throw error;
        }

        saveLendingsToLocalStorage();
        logActivity('lend:return', bookId !== null && bookId !== undefined
            ? `Returned book #${bookId} from "${lending.borrower}"`
            : `Returned all books from "${lending.borrower}"`);
        showToast(bookId !== null && bookId !== undefined ? "Book marked as returned." : "All books marked as returned.");
        renderLendingPage();
        renderStats();
        renderBooks();
    } catch (error) {
        // Rollback in-memory state on failure
        Object.assign(lending, prevSnapshot);
        console.error("Error updating lending:", error);
        showToast("Error updating record: " + (error.message || "Unknown error"));
    }
}

window.markReturned = async function (lendId, bookId = null) {
    await markReturned(lendId, bookId);
};

async function deleteLendingRecord(lendId) {
    if (!currentUser) {
        showToast("Login required to delete lending records.");
        if (typeof toggleLoginModal === 'function') toggleLoginModal(true);
        return;
    }
    if (!confirm("Are you sure you want to delete this lending record permanently?")) return;

    try {
        const { error } = await supabase.from('lendings').delete().eq('id', lendId);
        if (error) throw error;
        lendings = lendings.filter(l => String(l.id) !== String(lendId));
        saveLendingsToLocalStorage();
        logActivity('lend:delete', `Deleted lending record ${lendId}`);
        showToast("Lending record deleted.");
        renderLendingPage();
        renderStats();
        renderBooks();
    } catch (error) {
        console.error("Error deleting lending:", error);
        showToast("Failed to delete record: " + (error.message || "Unknown error"));
    }
}
window.deleteLendingRecord = deleteLendingRecord;

async function clearLendingHistory() {
    if (!currentUser) {
        showToast("Login required to clear history.");
        if (typeof toggleLoginModal === 'function') toggleLoginModal(true);
        return;
    }
    const history = lendings.filter(l => l.status === 'returned');
    if (history.length === 0) return showToast("No history to clear.");

    if (!confirm(`Are you sure you want to delete all ${history.length} returned records permanently?`)) return;

    try {
        const ids = history.map(l => l.id);
        const { error } = await supabase.from('lendings').delete().in('id', ids);
        if (error) throw error;
        lendings = lendings.filter(l => l.status !== 'returned');
        saveLendingsToLocalStorage();
        showToast("Lending history cleared.");
        renderLendingPage();
        renderStats();
    } catch (error) {
        console.error("Error clearing history:", error);
        showToast("Failed to clear history: " + (error.message || "Unknown error"));
    }
}
window.clearLendingHistory = clearLendingHistory;

async function saveData() {
    if (!currentUser) {
        console.warn("Unauthorized saveData attempt blocked.");
        return false;
    }
    const cleanBooks = books.filter(b => b !== null && b !== undefined);

    // Always save to localStorage first (instant, reliable)
    saveToLocalStorage();

    // Then try Supabase (upsert all changed books)
    try {
        const rows = cleanBooks.map(bookToDb);
        const BATCH_SIZE = 200;
        for (let i = 0; i < rows.length; i += BATCH_SIZE) {
            const chunk = rows.slice(i, i + BATCH_SIZE);
            const { error } = await supabase.from('books').upsert(chunk, { onConflict: 'id' });
            if (error) throw error;
        }
        return true;
    } catch (e) {
        console.error("Failed to save to Supabase:", e);
        showToast("Cloud save failed — data saved locally.");
        return false;
    }
}

// ==========================================
// DOM Elements
// ==========================================
// Tabs & Views
const tabBtns = document.querySelectorAll('.tab-btn');
const viewSections = document.querySelectorAll('.view-section');

// Search & Filter
const globalSearch = document.getElementById('global-search');
const clearSearchBtn = document.getElementById('clear-search-btn');
const filterCategory = document.getElementById('filter-category');
const filterLanguage = document.getElementById('filter-language');
const filterAvailability = document.getElementById('filter-availability');
const filterTag = document.getElementById('filter-tag');
const resetFiltersBtn = document.getElementById('reset-filters-btn');
const bookStats = document.getElementById('book-stats');
const booksGrid = document.getElementById('books-grid');
const exportCsvBtn = document.getElementById('export-csv');

// Pagination
const firstPageBtn = document.getElementById('first-page');
const prevPageBtn = document.getElementById('prev-page');
const nextPageBtn = document.getElementById('next-page');
const lastPageBtn = document.getElementById('last-page');
const pageInfo = document.getElementById('page-info');
const jumpPageInput = document.getElementById('jump-page-input');

// Form & Edit State
const addBookForm = document.getElementById('add-book-form');
const editBookId = document.getElementById('edit-book-id');
const formTitle = document.getElementById('form-title');
const formSubtitle = document.getElementById('form-subtitle');
const formSubmitBtn = document.getElementById('form-submit-btn');
const formCancelBtn = document.getElementById('form-cancel-btn');
const toastInfo = document.getElementById('toast');

// Tags Input
const tagsContainer = document.getElementById('tags-input-container');
const tagsWrapper = document.getElementById('tags-wrapper');
const tagsInput = document.getElementById('book-tags-input');

// Theme & View Settings
const htmlEl = document.documentElement;

const btnListView = document.getElementById('btn-list-view');
const btnGridView = document.getElementById('btn-grid-view');

// Import / Export
const importCsvBtn = document.getElementById('import-csv-btn');
const importCsvFile = document.getElementById('import-csv-file');

// Sort
const sortBySelect = document.getElementById('sort-by');

// ==========================================
// Authentication Handlers
// ==========================================

// Map username to internal Supabase email format
function getMimirEmail(username) {
    return `${username.toLowerCase().trim()}@mimir.local`;
}

async function signIn(username, password) {
    try {
        const email = getMimirEmail(username);
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        showToast("Logged in successfully!");
        return true;
    } catch (error) {
        console.error("Login Error:", error.message);
        let msg = "Login failed";
        if (error.message && (error.message.includes('Invalid login') || error.message.includes('invalid_credentials') || error.message.includes('Email not confirmed'))) {
            msg = "Invalid username or password";
        } else if (error.message && error.message.includes('rate limit')) {
            msg = "Too many failed attempts. Try again later";
        }
        showToast(`${msg}`);
        return false;
    }
}

async function logout() {
    try {
        await supabase.auth.signOut();
        showToast("Logged out.");
    } catch (error) {
        console.error("Logout failed:", error);
    }
}

// Initialization & Events
// ==========================================
document.addEventListener('DOMContentLoaded', async () => {
    // Clear session cache for fresh data on every load
    sessionStorage.clear();
    if ('caches' in window) {
        caches.keys().then(names => names.forEach(name => caches.delete(name)));
    }

    // Dark mode auto-detect on first visit
    if (!localStorage.getItem('mimirSettings') && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        document.documentElement.setAttribute('data-theme', 'dark');
    }

    // Show loading state before fetching
    isLoadingData = true;
    renderBooks(); // Show "Loading..." state

    await Promise.all([initData(), initLendings()]);
    const hasLoadedInitialData = true;
    isLoadingData = false;
    populateFilterDropdowns();
    renderBooks();

    // Auth Events
    const showLoginBtn = document.getElementById('show-login-btn');
    const logoutBtn = document.getElementById('logout-btn');
    if (showLoginBtn) showLoginBtn.addEventListener('click', () => toggleLoginModal(true));
    if (logoutBtn) logoutBtn.addEventListener('click', logout);

    // Auth State Observer (Supabase)
    supabase.auth.onAuthStateChange(async (event, session) => {
        const user = session?.user ?? null;
        currentUser = user;
        const userInfo = document.getElementById('user-info');
        const showLoginBtn = document.getElementById('show-login-btn');
        const userDisplayName = document.getElementById('user-display-name');

        if (user) {
            document.body.classList.add('logged-in');
            if (userInfo) userInfo.classList.remove('hidden');
            if (showLoginBtn) showLoginBtn.classList.add('hidden');

            // Get user data for role/username from users table
            try {
                const { data: userData } = await supabase
                    .from('users')
                    .select('username, role')
                    .eq('id', user.id)
                    .single();

                if (userData) {
                    userDisplayName.textContent = userData.username;
                    if (userData.role === 'admin') {
                        document.body.classList.add('is-admin');
                    }
                } else {
                    userDisplayName.textContent = (user.email || 'User').split('@')[0];
                }

                // Avoid duplicate fetch on INITIAL_SESSION right after DOMContentLoaded
                if (event === 'SIGNED_IN' || !hasLoadedInitialData) {
                    await Promise.all([initData(), initLendings()]);
                    populateFilterDropdowns();
                    renderBooks();
                } else {
                    // Re-render to reveal edit buttons for newly authenticated session
                    renderPage();
                }

                if (document.getElementById('view-lending').style.display !== 'none') {
                    renderLendingPage();
                }
            } catch (e) {
                userDisplayName.textContent = (user.email || 'User').split('@')[0];
            }
        } else {
            document.body.classList.remove('logged-in');
            document.body.classList.remove('is-admin');
            if (userInfo) userInfo.classList.add('hidden');
            if (showLoginBtn) showLoginBtn.classList.remove('hidden');

            if (books.length === 0) {
                await Promise.all([initData(), initLendings()]);
                populateFilterDropdowns();
                renderBooks();
            } else {
                renderPage();
            }

            const activeTab = document.querySelector('.tab-btn.active');
            if (activeTab && activeTab.classList.contains('auth-required')) {
                const homeTab = document.querySelector('.tab-btn[data-target="view-books"]');
                if (homeTab) homeTab.click();
            }
        }
    });

    // Tab Switching (with unsaved changes guard for Add/Edit Book)
    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const targetId = btn.dataset.target;
            const addSection = document.getElementById('add-book');
            const isLeavingAddForm = addSection && addSection.style.display !== 'none' && targetId !== 'add-book';

            if (isLeavingAddForm && isBookFormDirty) {
                if (!confirm('You have unsaved changes in the book form. Discard them?')) {
                    return;
                }
                isBookFormDirty = false;
            }

            tabBtns.forEach(t => t.classList.remove('active'));
            btn.classList.add('active');

            viewSections.forEach(s => {
                const isTarget = s.id === targetId;
                s.style.display = isTarget ? 'block' : 'none';
                if (!isTarget) return;

                if (s.id === 'view-books') {
                    renderBooks();
                } else if (s.id === 'view-stats') {
                    renderStats();
                    renderTagsDirectory();
                } else if (s.id === 'view-settings') {
                    // Show/Hide User Management button for Admin ONLY
                    const userMgmtBtn = document.getElementById('btn-show-user-mgmt');
                    if (userMgmtBtn) {
                        const isAdmin = document.body.classList.contains('is-admin');
                        userMgmtBtn.style.display = isAdmin ? 'inline-flex' : 'none';
                    }
                } else if (s.id === 'add-book') {
                    // Ensure form is reset when manually navigating to add/edit tab
                    if (!suppressNextAddTabReset) {
                        resetForm();
                    }
                    suppressNextAddTabReset = false;
                } else if (s.id === 'view-people') {
                    renderPeopleList();
                } else if (s.id === 'view-lending') {
                    const lendDateEl = document.getElementById('lend-date');
                    if (lendDateEl && !lendDateEl.value) {
                        lendDateEl.value = new Date().toISOString().split('T')[0];
                    }
                    renderLendingPage();
                } else if (s.id === 'view-wishlist') {
                    renderWishlist();
                }
            });
        });
    });

    // Filtering & Searching (debounced for search, direct for dropdowns)
    let searchDebounceTimer;
    globalSearch.addEventListener('input', () => {
        if (clearSearchBtn) {
            clearSearchBtn.style.display = globalSearch.value.trim() !== '' ? 'block' : 'none';
        }
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(applyFilters, 250);
    });

    globalSearch.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            clearTimeout(searchDebounceTimer);
            applyFilters();
        }
    });

    if (clearSearchBtn) {
        clearSearchBtn.addEventListener('click', () => {
            globalSearch.value = '';
            clearSearchBtn.style.display = 'none';
            applyFilters();
            globalSearch.focus();
        });
    }

    filterCategory.addEventListener('change', applyFilters);
    filterLanguage.addEventListener('change', applyFilters);
    if (filterAvailability) filterAvailability.addEventListener('change', applyFilters);
    if (filterTag) filterTag.addEventListener('change', applyFilters);
    sortBySelect.addEventListener('change', applyFilters);

    if (resetFiltersBtn) {
        resetFiltersBtn.addEventListener('click', resetAllFilters);
    }

    // Scroll to Top
    const scrollToTopBtn = document.getElementById('scroll-to-top-btn');
    if (scrollToTopBtn) {
        window.addEventListener('scroll', () => {
            if (window.scrollY > 300) {
                scrollToTopBtn.style.display = 'flex';
            } else {
                scrollToTopBtn.style.display = 'none';
            }
        });
    }

    // --- UX Improvements (Phase 2 & v2.3) ---

    // Header Theme Toggle (Improvement 9)
    const headerThemeBtn = document.getElementById('header-theme-toggle');
    if (headerThemeBtn) {
        headerThemeBtn.addEventListener('click', () => {
            const current = currentSettings.theme;
            const isDarkOrSpecial = current !== 'light' && current !== 'contrast' && current !== 'sepia';
            setTheme(isDarkOrSpecial ? 'light' : 'dark');
        });
    }

    // Mobile Filters Toggle (Improvement 10)
    const mobileFiltersBtn = document.getElementById('mobile-filters-btn');
    const filtersPanel = document.getElementById('filters-panel');
    if (mobileFiltersBtn && filtersPanel) {
        mobileFiltersBtn.addEventListener('click', () => {
            filtersPanel.classList.toggle('show');
            if (filtersPanel.classList.contains('show')) {
                mobileFiltersBtn.innerHTML = `
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right:0.5rem; vertical-align:-3px;">
                        <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon>
                    </svg> Hide Filters`;
            } else {
                mobileFiltersBtn.innerHTML = `
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right:0.5rem; vertical-align:-3px;">
                        <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon>
                    </svg> Show Filters & Sorting`;
            }
        });
    }

    // Mobile Bottom Navigation Bar (Item 4)
    const mobNavBtns = document.querySelectorAll('.mob-nav-btn');
    mobNavBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const targetId = btn.dataset.target;
            const correspondingTab = document.querySelector(`.tab-btn[data-target="${targetId}"]`);
            if (correspondingTab) {
                correspondingTab.click();
            }
            mobNavBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
        });
    });

    // Sync tab button clicks to mobile nav
    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const targetId = btn.dataset.target;
            mobNavBtns.forEach(b => {
                b.classList.toggle('active', b.dataset.target === targetId);
            });
        });
    });

    // Pull to Refresh (Mobile) — ignore swipes inside modals or scrollable containers
    let touchStartY = 0;
    let touchStartedInModalOrScroll = false;
    window.addEventListener('touchstart', (e) => {
        touchStartY = e.touches[0].clientY;
        touchStartedInModalOrScroll = Boolean(e.target.closest('.modal-overlay, .table-responsive, #lending-history-container, #activity-logs-container'));
    }, { passive: true });
    window.addEventListener('touchend', (e) => {
        if (touchStartedInModalOrScroll) return;
        const touchEndY = e.changedTouches[0].clientY;
        if (window.scrollY === 0 && touchEndY > touchStartY + 120) {
            showToast("Refreshing data...");
            Promise.all([initData(), initLendings()]).then(() => {
                populateFilterDropdowns();
                renderBooks();
            });
        }
    }, { passive: true });

    // Enhanced Pagination (Item 1)
    if (firstPageBtn) {
        firstPageBtn.addEventListener('click', () => {
            if (currentPage > 1) {
                currentPage = 1;
                renderPage();
                scrollToGridTop();
            }
        });
    }

    prevPageBtn.addEventListener('click', () => {
        if (currentPage > 1) {
            currentPage--;
            renderPage();
            scrollToGridTop();
        }
    });

    nextPageBtn.addEventListener('click', () => {
        const maxPage = Math.max(1, Math.ceil(filteredBooks.length / PAGE_SIZE));
        if (currentPage < maxPage) {
            currentPage++;
            renderPage();
            scrollToGridTop();
        }
    });

    if (lastPageBtn) {
        lastPageBtn.addEventListener('click', () => {
            const maxPage = Math.max(1, Math.ceil(filteredBooks.length / PAGE_SIZE));
            if (currentPage < maxPage) {
                currentPage = maxPage;
                renderPage();
                scrollToGridTop();
            }
        });
    }

    if (jumpPageInput) {
        jumpPageInput.addEventListener('change', (e) => {
            const maxPage = Math.max(1, Math.ceil(filteredBooks.length / PAGE_SIZE));
            let val = parseInt(e.target.value, 10);
            if (isNaN(val) || val < 1) val = 1;
            if (val > maxPage) val = maxPage;
            currentPage = val;
            renderPage();
            scrollToGridTop();
        });
    }

    // Modal Accessibility & Keyboard Navigation (Item 19)
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            toggleLoginModal(false);
            toggleTagMgmtModal(false);
            toggleCategoryMgmtModal(false);
            toggleUserMgmtModal(false);
            if (typeof toggleActivityLogModal === 'function') toggleActivityLogModal(false);
            if (typeof toggleRandomBookModal === 'function') toggleRandomBookModal(false);
            if (typeof toggleDuplicatesModal === 'function') toggleDuplicatesModal(false);
            const lendingResults = document.getElementById('lending-search-results');
            if (lendingResults) lendingResults.style.display = 'none';
        }
    });

    // Close modals on clicking backdrop
    document.querySelectorAll('.modal-overlay').forEach(modal => {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                modal.style.display = 'none';
            }
        });
    });

    // Grid Delegate clicks for Edit & Copy
    booksGrid.addEventListener('click', (e) => {
        const editBtn = e.target.closest('.edit-book-btn');
        if (editBtn) {
            const id = parseInt(editBtn.dataset.id, 10);
            startEditMode(id);
            return;
        }
        const copyBtn = e.target.closest('.card-copy-btn');
        if (copyBtn) {
            const id = parseInt(copyBtn.dataset.id, 10);
            copyBookDetails(id);
        }
    });

    // Track unsaved changes in Add/Edit form
    addBookForm.addEventListener('input', () => { isBookFormDirty = true; });
    addBookForm.addEventListener('change', () => { isBookFormDirty = true; });

    // Form Interactions
    formCancelBtn.addEventListener('click', () => {
        resetForm();
    });

    const deleteBookBtn = document.getElementById('delete-book-btn');
    if (deleteBookBtn) deleteBookBtn.addEventListener('click', deleteBook);

    addBookForm.addEventListener('submit', async (e) => {
        e.preventDefault();

        const seriesName = (document.getElementById('book-series')?.value || '').trim();
        const volumeNum = (document.getElementById('book-volume')?.value || '').trim();
        const cleanTags = currentTags.filter(t => !t.toLowerCase().startsWith('series:'));
        if (seriesName) {
            cleanTags.push(`series:${seriesName}${volumeNum ? ` #${volumeNum}` : ''}`);
        }

        const bookData = {
            name: document.getElementById('book-name').value.trim(),
            sinhalaName: document.getElementById('book-sinhala-name').value.trim(),
            author: document.getElementById('book-author').value.trim(),
            authorSinhala: document.getElementById('book-author-sinhala').value.trim(),
            translator: document.getElementById('book-translator').value.trim(),
            translatorSinhala: document.getElementById('book-translator-sinhala').value.trim(),
            language: document.getElementById('book-language').value,
            category: document.getElementById('book-category').value,
            tags: cleanTags
        };

        if (isEditing) {
            const id = parseInt(editBookId.value, 10);
            const index = books.findIndex(b => b.id === id);
            if (index !== -1) {
                books[index] = { ...books[index], ...bookData };
            }
            showToast(`"${bookData.name}" updated`);
            logActivity('book:edit', `Edited book "${bookData.name}" (ID: ${id})`);
        } else {
            // Duplicate detection
            const duplicate = books.find(b =>
                b.name.toLowerCase() === bookData.name.toLowerCase() &&
                (b.author || '').toLowerCase() === (bookData.author || '').toLowerCase()
            );
            if (duplicate && !confirm(`A book with the same title and author already exists (ID: ${duplicate.id}).\n\nDo you still want to add it?`)) {
                return;
            }
            bookData.id = generateId();
            books.push(bookData);
            showToast(`"${bookData.name}" added`);
            logActivity('book:add', `Added book "${bookData.name}" (ID: ${bookData.id})`);
        }

        await saveData();
        populateFilterDropdowns();
        resetForm();

        // Go back to view tab automatically
        tabBtns[0].click();
    });

    // Initialize Autocomplete for Book Form + Sinhala Auto-Fill
    setupAutocomplete('book-name', 'name', 'autocomplete-bookname');
    setupAutocomplete('book-author', 'author', 'autocomplete-author', (val) => autoFillPersonSinhala('author', val));
    setupAutocomplete('book-author-sinhala', 'authorSinhala', 'autocomplete-author-sinhala');
    setupAutocomplete('book-translator', 'translator', 'autocomplete-translator', (val) => autoFillPersonSinhala('translator', val));
    setupAutocomplete('book-translator-sinhala', 'translatorSinhala', 'autocomplete-translator-sinhala');
    setupAutocomplete('book-tags-input', 'tags', 'autocomplete-tags', (val) => {
        addTag(val);
        tagsInput.value = '';
    });

    // Blur auto-fill for Sinhala Author/Translator & Auto-Detect Language
    const authorInputEl = document.getElementById('book-author');
    if (authorInputEl) authorInputEl.addEventListener('blur', () => autoFillPersonSinhala('author', authorInputEl.value));
    const translatorInputEl = document.getElementById('book-translator');
    if (translatorInputEl) translatorInputEl.addEventListener('blur', () => autoFillPersonSinhala('translator', translatorInputEl.value));

    const sinNameInputEl = document.getElementById('book-sinhala-name');
    const engNameInputEl = document.getElementById('book-name');
    const langSelectEl = document.getElementById('book-language');
    const autoDetectBookLanguage = () => {
        if (!langSelectEl || langSelectEl.value) return;
        const hasSinhala = /[\u0D80-\u0DFF]/.test((sinNameInputEl?.value || '') + (engNameInputEl?.value || ''));
        if (hasSinhala && [...langSelectEl.options].some(o => o.value === 'Sinhala')) {
            langSelectEl.value = 'Sinhala';
        } else if (engNameInputEl?.value.trim() && [...langSelectEl.options].some(o => o.value === 'English')) {
            langSelectEl.value = 'English';
        }
    };
    if (sinNameInputEl) sinNameInputEl.addEventListener('blur', autoDetectBookLanguage);
    if (engNameInputEl) engNameInputEl.addEventListener('blur', autoDetectBookLanguage);

    // Language Toggle logic
    const langBtns = document.querySelectorAll('.lang-btn');
    langBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            langBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            viewMode = btn.dataset.lang;
            renderPage(); // Refresh current view with new mode
        });
    });

    // Tags Input Logic
    tagsContainer.addEventListener('click', () => tagsInput.focus());

    tagsInput.addEventListener('focus', () => tagsContainer.classList.add('focused'));
    tagsInput.addEventListener('blur', () => {
        tagsContainer.classList.remove('focused');
        addTag(tagsInput.value);
    });

    tagsInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            addTag(tagsInput.value);
        } else if (e.key === 'Backspace' && tagsInput.value === '' && currentTags.length > 0) {
            removeTag(currentTags.length - 1);
        }
    });

    // CSV Import / Export
    exportCsvBtn.addEventListener('click', exportToCsv);
    importCsvBtn.addEventListener('click', () => importCsvFile.click());
    importCsvFile.addEventListener('change', handleCsvImport);

    // Lending Form
    const lendingForm = document.getElementById('add-lending-form');
    if (lendingForm) {
        const lendDateEl = document.getElementById('lend-date');
        if (lendDateEl && !lendDateEl.value) {
            lendDateEl.value = new Date().toISOString().split('T')[0];
        }

        lendingForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (lendingSelectedBooks.length === 0) return showToast("Select at least one book.");

            const lendDateVal = document.getElementById('lend-date').value || new Date().toISOString().split('T')[0];
            const dueDateVal = document.getElementById('lend-due-date')?.value || null;
            const record = {
                borrower: document.getElementById('lendee-name').value.trim(),
                lendDate: lendDateVal,
                returnDate: dueDateVal,
                books: lendingSelectedBooks.map(b => ({ id: b.id, name: b.name })),
                status: 'lent'
            };

            const success = await saveLending(record);
            if (success) {
                resetLendingForm();
                renderLendingPage();
                renderBooks();
                renderLendingSummaryStats();
            }
        });
    }

    const lendingSearchInput = document.getElementById('lending-book-search');
    if (lendingSearchInput) {
        lendingSearchInput.addEventListener('input', (e) => updateLendingAutocomplete(e.target.value));
    }

    // Dismiss lending book search results when clicking outside
    document.addEventListener('click', (e) => {
        const searchInput = document.getElementById('lending-book-search');
        const resultsContainer = document.getElementById('lending-search-results');
        if (resultsContainer && searchInput && !resultsContainer.contains(e.target) && e.target !== searchInput) {
            resultsContainer.style.display = 'none';
        }
    });

    // Feature 17: Borrower Autocomplete
    setupLendeeAutocomplete();

    // Initialize Settings UI and Themes
    initSettings();
    initTheme();
    renderSettingsPage();
});

// ==========================================
// Core Functions
// ==========================================

function initTheme() {
    const savedTheme = localStorage.getItem('mimir_theme') || 'light';
    window.setTheme(savedTheme);

    // Setup Layout Option Defaults
    const lastViewMode = localStorage.getItem('mimir_view');
    if (lastViewMode) {
        setViewMode(lastViewMode);
    } else if (window.innerWidth < 768) {
        // Mobile Request: Default to Grid on Mobile if no preference
        setViewMode('grid');
    } else {
        // Default for desktop or larger screens if no preference
        setViewMode('grid');
    }
}

// DEPRECATED: Old setTheme removed in favor of window.setTheme at line 2098


function scrollToGridTop() {
    const el = document.getElementById('books-grid') || document.querySelector('.search-bar-container');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Singlish Phonetic Transliteration (Item 8)
function singlishToSinhala(text) {
    if (!text || typeof text !== 'string') return '';
    let s = text.toLowerCase().trim();

    const multiMap = [
        ['aae', 'ඈ'], ['aa', 'ආ'], ['ae', 'ඇ'], ['ii', 'ඊ'], ['ee', 'ඊ'],
        ['uu', 'ඌ'], ['oo', 'ඌ'], ['ei', 'ඒ'], ['ou', 'ඖ'], ['ai', 'ඓ'],
        ['au', 'ඖ'], ['th', 'ත'], ['dh', 'ද'], ['sh', 'ශ'], ['ch', 'ච'],
        ['kh', 'ඛ'], ['gh', 'ඝ'], ['ph', 'ඵ'], ['bh', 'භ'], ['jh', 'ඣ'],
        ['gn', 'ඥ'], ['nd', 'ඳ'], ['mb', 'ඹ'], ['ng', 'ඟ']
    ];

    const conMap = {
        'k': 'ක', 'g': 'ග', 'c': 'ච', 'j': 'ජ', 't': 'ට', 'd': 'ඩ',
        'n': 'න', 'p': 'ප', 'b': 'බ', 'm': 'ම', 'y': 'ය', 'r': 'ර',
        'l': 'ල', 'w': 'ව', 'v': 'ව', 's': 'ස', 'h': 'හ'
    };

    const vowelDiacritics = [
        ['aae', 'ෑ'], ['aa', 'ා'], ['ae', 'ැ'], ['ii', 'ී'], ['ee', 'ී'],
        ['uu', 'ූ'], ['oo', 'ූ'], ['ei', 'ේ'], ['ou', 'ෞ'], ['ai', 'ෛ'],
        ['au', 'ෞ'], ['a', ''], ['i', 'ි'], ['u', 'ු'], ['e', 'ෙ'], ['o', 'ො']
    ];

    const standaloneVowels = {
        'a': 'අ', 'i': 'ඉ', 'u': 'උ', 'e': 'එ', 'o': 'ඔ'
    };

    let result = '';
    let i = 0;
    while (i < s.length) {
        let matchedConsonant = '';
        let conLen = 0;
        for (const [m, c] of multiMap) {
            if (s.startsWith(m, i) && !['aae','aa','ae','ii','ee','uu','oo','ei','ou','ai','au'].includes(m)) {
                matchedConsonant = c;
                conLen = m.length;
                break;
            }
        }
        if (!matchedConsonant && conMap[s[i]]) {
            matchedConsonant = conMap[s[i]];
            conLen = 1;
        }

        if (matchedConsonant) {
            i += conLen;
            let matchedVowel = '';
            let vLen = 0;
            for (const [v, d] of vowelDiacritics) {
                if (s.startsWith(v, i)) {
                    matchedVowel = d;
                    vLen = v.length;
                    break;
                }
            }
            if (vLen > 0) {
                result += matchedConsonant + matchedVowel;
                i += vLen;
            } else {
                result += matchedConsonant + '්';
            }
        } else {
            let matchedStandalone = '';
            let vLen = 0;
            for (const [v, d] of multiMap) {
                if (s.startsWith(v, i) && ['aae','aa','ae','ii','ee','uu','oo','ei','ou','ai','au'].includes(v)) {
                    matchedStandalone = d;
                    vLen = v.length;
                    break;
                }
            }
            if (!matchedStandalone && standaloneVowels[s[i]]) {
                matchedStandalone = standaloneVowels[s[i]];
                vLen = 1;
            }

            if (matchedStandalone) {
                result += matchedStandalone;
                i += vLen;
            } else {
                result += s[i];
                i++;
            }
        }
    }
    return result;
}

function normalizeSinhala(text) {
    if (!text || typeof text !== 'string') return '';
    return text.toLowerCase()
        .replace(/ළ/g, 'ල')
        .replace(/ණ/g, 'න')
        .replace(/[ශෂ]/g, 'ස')
        .replace(/ෘ/g, 'ු')
        .replace(/ෲ/g, 'ූ');
}

function resetAllFilters() {
    globalSearch.value = '';
    if (clearSearchBtn) clearSearchBtn.style.display = 'none';
    filterCategory.value = '';
    filterLanguage.value = '';
    if (filterAvailability) filterAvailability.value = '';
    if (filterTag) filterTag.value = '';
    sortBySelect.value = 'newest';
    applyFilters();
    showToast('Filters reset.');
}

function generateId() {
    if (books.length === 0) return 1;
    const maxId = Math.max(...books.map(b => b.id));
    return maxId + 1;
}

function populateFilterDropdowns() {
    const categories = [...new Set(books.map(b => b.category).filter(Boolean))].sort();
    const languages = [...new Set(books.map(b => b.language).filter(Boolean))].sort();
    const allTags = [...new Set(books.flatMap(b => b.tags || []).filter(Boolean))].sort((a, b) => a.localeCompare(b));

    // Preserve current selection if possible
    const currentCat = filterCategory.value;
    const currentLang = filterLanguage.value;
    const currentTag = filterTag ? filterTag.value : '';

    filterCategory.innerHTML = '<option value="">All Categories</option>' +
        categories.map(c => `<option value="${escapeHTML(c)}">${escapeHTML(c)}</option>`).join('');

    filterLanguage.innerHTML = '<option value="">All Languages</option>' +
        languages.map(l => `<option value="${escapeHTML(l)}">${escapeHTML(l)}</option>`).join('');

    if (filterTag) {
        filterTag.innerHTML = '<option value="">All Tags</option>' +
            allTags.map(t => `<option value="${escapeHTML(t)}">${escapeHTML(t)}</option>`).join('');
        if (allTags.includes(currentTag)) filterTag.value = currentTag;
    }

    if (categories.includes(currentCat)) filterCategory.value = currentCat;
    if (languages.includes(currentLang)) filterLanguage.value = currentLang;
}

function applyFilters() {
    const query = globalSearch.value.toLowerCase().trim();
    const cat = filterCategory.value;
    const lang = filterLanguage.value;
    const sortVal = sortBySelect.value;
    const availabilityVal = filterAvailability ? filterAvailability.value : '';
    const tagVal = filterTag ? filterTag.value : '';

    let baseBooks = [...books];

    // Sorting Logic (Item 10: Sinhala Alphabetical Sorting)
    if (sortVal === 'newest') {
        baseBooks.sort((a, b) => b.id - a.id);
    } else if (sortVal === 'oldest') {
        baseBooks.sort((a, b) => a.id - b.id);
    } else if (sortVal === 'idAsc') {
        baseBooks.sort((a, b) => a.id - b.id);
    } else if (sortVal === 'idDesc') {
        baseBooks.sort((a, b) => b.id - a.id);
    } else if (sortVal === 'titleAsc') {
        baseBooks.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sortVal === 'titleDesc') {
        baseBooks.sort((a, b) => b.name.localeCompare(a.name));
    } else if (sortVal === 'titleSinAsc') {
        baseBooks.sort((a, b) => (a.sinhalaName || a.name).localeCompare(b.sinhalaName || b.name, 'si', { sensitivity: 'base' }));
    } else if (sortVal === 'authorAsc') {
        baseBooks.sort((a, b) => a.author.localeCompare(b.author));
    } else if (sortVal === 'authorSinAsc') {
        baseBooks.sort((a, b) => (a.authorSinhala || a.author).localeCompare(b.authorSinhala || b.author, 'si', { sensitivity: 'base' }));
    }

    const queryNumeric = !isNaN(query) && query !== "" ? parseInt(query, 10) : null;
    const isLatinOnly = /^[a-zA-Z0-9\s]+$/.test(query);
    const querySin = (isLatinOnly && query) ? singlishToSinhala(query) : '';
    const querySinNorm = querySin ? normalizeSinhala(querySin) : '';
    const queryNorm = normalizeSinhala(query);

    filteredBooks = baseBooks.filter(b => {
        // Multi-Facet Dropdown filters (Item 2)
        if (cat && b.category !== cat) return false;
        if (lang && b.language !== lang) return false;
        if (tagVal && !(b.tags || []).includes(tagVal)) return false;

        if (availabilityVal) {
            const isLent = lendings.some(l => l.status === 'lent' && Array.isArray(l.books) && l.books.some(lb => String(lb.id) === String(b.id) && !lb.returned));
            if (availabilityVal === 'available' && isLent) return false;
            if (availabilityVal === 'lent' && !isLent) return false;
        }

        // Text Search with Singlish Transliteration (Item 8)
        if (query) {
            if (queryNumeric !== null && b.id === queryNumeric) return true;

            const tagsStr = (b.tags || []).join(' ');
            const searchable = `${b.name} ${b.sinhalaName || ''} ${b.author} ${b.authorSinhala || ''} ${b.translator || ''} ${b.translatorSinhala || ''} ${b.category} ${b.language} ${tagsStr}`.toLowerCase();
            if (searchable.includes(query)) return true;

            // Check Singlish transliteration against Sinhala fields
            if (querySinNorm) {
                const sinCombined = normalizeSinhala(`${b.sinhalaName || ''} ${b.authorSinhala || ''} ${b.translatorSinhala || ''}`);
                if (sinCombined.includes(querySinNorm)) return true;
            }
            if (queryNorm) {
                const sinCombined = normalizeSinhala(`${b.sinhalaName || ''} ${b.authorSinhala || ''} ${b.translatorSinhala || ''}`);
                if (sinCombined.includes(queryNorm)) return true;
            }

            return false;
        }

        return true;
    });

    // Final sorting to put exact ID match at the top if searching by number
    if (queryNumeric !== null) {
        filteredBooks.sort((a, b) => {
            if (a.id === queryNumeric) return -1;
            if (b.id === queryNumeric) return 1;
            return 0; // maintain relative order for others
        });
    }

    currentPage = 1;
    renderPage();
}

function renderPage() {
    const totalItems = filteredBooks.length;

    if (totalItems === 0) {
        if (isLoadingData) {
            booksGrid.innerHTML = `
                <div class="empty-state">
                    <div style="font-size:2rem; margin-bottom:1rem; animation: spin 1s linear infinite;">⏳</div>
                    <h3>Loading library...</h3>
                    <p>Fetching books from the cloud database.</p>
                </div>
            `;
            bookStats.textContent = 'Loading...';
        } else {
            booksGrid.innerHTML = `
                <div class="empty-state">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>
                    <h3>No books found</h3>
                    <p>Try adjusting your search or filters.</p>
                </div>
            `;
            bookStats.textContent = 'Showing 0 books';
        }
        updatePaginationInfo(0);
        return;
    }

    const startIndex = (currentPage - 1) * PAGE_SIZE;
    const endIndex = Math.min(startIndex + PAGE_SIZE, totalItems);
    const pageItems = filteredBooks.slice(startIndex, endIndex);

    try {
        const sinFirst = currentSettings.bilingualPrecedence === 'sin-first';

        booksGrid.innerHTML = pageItems.map(book => {
            const rawTags = book.tags || [];
            const seriesTag = rawTags.find(t => t.toLowerCase().startsWith('series:'));
            const displayTags = rawTags.filter(t => !t.toLowerCase().startsWith('series:'));

            const seriesHtml = seriesTag
                ? `<div class="series-badge">${escapeHTML(seriesTag.replace(/^series:/i, 'Series: '))}</div>`
                : '';

            const tagsHtml = displayTags.length > 0 ?
                `<div class="book-tags">${displayTags.map(t => `<span class="book-tag-chip clickable" data-filter-type="tag" data-filter-value="${escapeHTML(t)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path><line x1="7" y1="7" x2="7.01" y2="7"></line></svg>${escapeHTML(t)}</span>`).join('')}</div>`
                : '';

            const isSin = viewMode === 'sin';
            const isEng = viewMode === 'eng';

            // Title Rendering (Item 9: Bilingual Precedence)
            let titleDisplay = `<div class="book-title">${escapeHTML(book.name)}</div>`;
            if (isSin && book.sinhalaName) {
                titleDisplay = `<div class="book-title" lang="si">${escapeHTML(book.sinhalaName)}</div>`;
            } else if (!isEng && book.sinhalaName) {
                if (sinFirst) {
                    titleDisplay = `<div class="book-title" lang="si">${escapeHTML(book.sinhalaName)}</div>
                                <div class="book-sinhala-title">${escapeHTML(book.name)}</div>`;
                } else {
                    titleDisplay = `<div class="book-title">${escapeHTML(book.name)}</div>
                                <div class="book-sinhala-title" lang="si">${escapeHTML(book.sinhalaName)}</div>`;
                }
            }

            // Author Rendering (Item 9: Bilingual Precedence)
            let authorDisplay = `<div class="clickable-name" data-filter-type="author" data-filter-value="${escapeHTML(book.author)}">${escapeHTML(book.author)}</div>`;
            if (isSin && book.authorSinhala) {
                authorDisplay = `<div class="clickable-name" lang="si" data-filter-type="author" data-filter-value="${escapeHTML(book.author)}">${escapeHTML(book.authorSinhala)}</div>`;
            } else if (!isEng && book.authorSinhala) {
                if (sinFirst) {
                    authorDisplay = `<div class="clickable-name" lang="si" data-filter-type="author" data-filter-value="${escapeHTML(book.author)}">${escapeHTML(book.authorSinhala)}</div>
                                 <div class="sinhala-meta">(${escapeHTML(book.author)})</div>`;
                } else {
                    authorDisplay = `<div class="clickable-name" data-filter-type="author" data-filter-value="${escapeHTML(book.author)}">${escapeHTML(book.author)}</div>
                                 <div class="sinhala-meta" lang="si">(${escapeHTML(book.authorSinhala)})</div>`;
                }
            }

            // Translator Rendering
            let translatorHtml = '';
            if (book.translator || book.translatorSinhala) {
                let transDisplay = '';
                if (isSin && book.translatorSinhala) {
                    transDisplay = `<div class="clickable-name" lang="si" data-filter-type="author" data-filter-value="${escapeHTML(book.translator)}">${escapeHTML(book.translatorSinhala)}</div>`;
                } else if (!isEng && book.translatorSinhala) {
                    if (sinFirst) {
                        transDisplay = `<div class="clickable-name" lang="si" data-filter-type="author" data-filter-value="${escapeHTML(book.translator)}">${escapeHTML(book.translatorSinhala)}</div>
                                     <div class="sinhala-meta">(${escapeHTML(book.translator)})</div>`;
                    } else {
                        transDisplay = `<div class="clickable-name" data-filter-type="author" data-filter-value="${escapeHTML(book.translator)}">${escapeHTML(book.translator)}</div>
                                     <div class="sinhala-meta" lang="si">(${escapeHTML(book.translatorSinhala)})</div>`;
                    }
                } else {
                    transDisplay = `<div class="clickable-name" data-filter-type="author" data-filter-value="${escapeHTML(book.translator)}">${escapeHTML(book.translator)}</div>`;
                }
                translatorHtml = `<div class="book-translator-row"><div class="meta-item"><div class="translator-label">Translated by</div> ${transDisplay}</div></div>`;
            } else {
                translatorHtml = '<div class="book-translator-row book-translator-empty"></div>';
            }

            const isLent = lendings.some(l => l.status === 'lent' && Array.isArray(l.books) && l.books.some(lb => String(lb.id) === String(book.id) && !lb.returned));
            const lentBadge = isLent ? `<span class="lent-symbol" title="Currently Lent Out" aria-label="Currently Lent Out"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></span>` : '';

            return `
            <div class="book-card" data-id="${book.id}" data-category="${escapeHTML(book.category)}">
                <div class="book-id">
                    ${String(book.id).padStart(4, '0')}
                    ${lentBadge}
                </div>
                <div class="book-main">
                    ${titleDisplay}
                    ${seriesHtml}
                </div>
                <div class="book-author">${authorDisplay}</div>
                ${translatorHtml}
                <div class="book-meta">
                    <div class="meta-item" style="gap: 0.75rem;">
                        <span class="tag clickable" data-filter-type="category" data-filter-value="${escapeHTML(book.category)}">${escapeHTML(book.category)}</span>
                        <span class="tag" style="background: transparent; border: 1px solid var(--border-color);">${escapeHTML(book.language)}</span>
                    </div>
                </div>
                ${isEng ? '' : tagsHtml}
                <button type="button" class="card-copy-btn" data-id="${book.id}" title="Copy book details" aria-label="Copy book details">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                </button>
                ${currentUser ? `
                <button class="edit-book-btn" data-id="${book.id}" title="Edit Book">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.121a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                </button>
                ` : ''}
            </div>
        `;
        }).join('');

        // Attach event listeners to newly rendered items instead of inline onclick
        booksGrid.querySelectorAll('.clickable, .clickable-name, .tag.clickable, .book-tag-chip.clickable').forEach(el => {
            el.addEventListener('click', (e) => {
                const type = el.dataset.filterType;
                const val = el.dataset.filterValue || el.innerText.trim();

                if (el.classList.contains('book-tag-chip')) {
                    filterByTag(val);
                } else if (el.classList.contains('tag')) {
                    filterByCategory(val);
                } else if (el.classList.contains('clickable-name')) {
                    searchByCreator(val);
                }
            });
        });

        bookStats.textContent = `Showing ${startIndex + 1}-${endIndex} of ${totalItems} books`;
        updatePaginationInfo(totalItems);
    } catch (error) {
        console.error("Error rendering books page:", error);
        booksGrid.innerHTML = `
            <div class="empty-state">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom:0.75rem; color:var(--text-secondary);"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                <h3>Unable to render books</h3>
                <p>An error occurred mapping book records. Reload the page to try again.</p>
                <p style="font-size:0.8rem; opacity:0.7; margin-top:1rem;">${escapeHTML(error.message)}</p>
            </div>
        `;
    }
}

function renderBooks() {
    applyFilters();
}

function updatePaginationInfo(totalItems) {
    const maxPage = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
    pageInfo.textContent = `Page ${currentPage} of ${maxPage}`;

    if (firstPageBtn) firstPageBtn.disabled = currentPage <= 1;
    prevPageBtn.disabled = currentPage <= 1;
    nextPageBtn.disabled = currentPage >= maxPage;
    if (lastPageBtn) lastPageBtn.disabled = currentPage >= maxPage;

    if (jumpPageInput) {
        jumpPageInput.value = currentPage;
        jumpPageInput.max = maxPage;
    }

    // Render per-page selector if it doesn't already exist
    if (!document.getElementById('per-page-select')) {
        const perPageSelect = document.createElement('select');
        perPageSelect.id = 'per-page-select';
        perPageSelect.className = 'per-page-select';
        perPageSelect.style.cssText = 'padding:0.4rem 0.6rem; border:1px solid var(--border-color); border-radius:var(--radius-md); background:var(--surface-color); color:var(--text-primary); font-size:0.85rem; margin-right:0.5rem;';
        perPageSelect.innerHTML = `
            <option value="12">12 / page</option>
            <option value="24">24 / page</option>
            <option value="48">48 / page</option>
            <option value="96">96 / page</option>
            <option value="99999">View All</option>
        `;
        perPageSelect.value = PAGE_SIZE;
        perPageSelect.onchange = (e) => {
            PAGE_SIZE = parseInt(e.target.value, 10);
            currentPage = 1;
            renderPage();
            scrollToGridTop();
        };
        // Insert before first button or prev button
        const targetBtn = firstPageBtn || prevPageBtn;
        targetBtn.parentElement.insertBefore(perPageSelect, targetBtn);
    } else {
        document.getElementById('per-page-select').value = PAGE_SIZE;
    }
}

// ==========================================
// Autocomplete Implementation
// ==========================================
function setupAutocomplete(inputId, dataField, listId, onSelect = null) {
    const input = document.getElementById(inputId);
    const list = document.getElementById(listId);
    if (!input || !list) return;

    const handleInput = () => {
        const val = input.value.trim().toLowerCase();

        if (!val) {
            list.style.display = 'none';
            return;
        }

        // Extract unique values for the field, handle arrays (like tags)
        let allVals = [];
        books.forEach(b => {
            const fieldVal = b[dataField];
            if (Array.isArray(fieldVal)) {
                allVals.push(...fieldVal);
            } else if (fieldVal) {
                allVals.push(fieldVal);
            }
        });

        const uniqueVals = [...new Set(allVals)];
        const matches = uniqueVals.filter(v => v.toLowerCase().includes(val)).slice(0, 5); // Limit 5

        if (matches.length > 0) {
            list.innerHTML = matches.map(m => `<li>${escapeHTML(m)}</li>`).join('');
            list.style.display = 'block';

            // Add click handlers
            list.querySelectorAll('li').forEach(li => {
                li.addEventListener('mousedown', (e) => {
                    // Use mousedown to trigger before blur
                    e.preventDefault();
                    const selectedValue = li.textContent;
                    if (onSelect) {
                        onSelect(selectedValue);
                    } else {
                        input.value = selectedValue;
                    }
                    list.style.display = 'none';
                });
            });
        } else {
            list.style.display = 'none';
        }
    };

    input.addEventListener('input', handleInput);

    input.addEventListener('focus', () => {
        if (input.value.trim()) handleInput();
    });

    // Close list when clicking outside or blur
    input.addEventListener('blur', () => {
        // Delay to allow mousedown on list items to fire
        setTimeout(() => {
            list.style.display = 'none';
        }, 200);
    });
}

// Autocomplete for Borrowers (Lending form)
function setupLendeeAutocomplete() {
    const inputId = 'lendee-name';
    const listId = 'autocomplete-lendee';
    const input = document.getElementById(inputId);
    const list = document.getElementById(listId);
    if (!input || !list) return;

    const handleInput = () => {
        const val = input.value.trim().toLowerCase();
        if (!val) {
            list.style.display = 'none';
            return;
        }

        // Extract unique borrowers
        const allBorrowers = lendings.map(l => l.borrower).filter(b => b);
        const uniqueVals = [...new Set(allBorrowers)];

        const matches = uniqueVals.filter(v => v.toLowerCase().includes(val)).slice(0, 5); // Limit 5

        if (matches.length > 0) {
            list.innerHTML = matches.map(m => `<li>${escapeHTML(m)}</li>`).join('');
            list.style.display = 'block';

            // Add click handlers
            list.querySelectorAll('li').forEach(li => {
                li.addEventListener('mousedown', (e) => {
                    e.preventDefault();
                    input.value = li.textContent;
                    list.style.display = 'none';
                });
            });
        } else {
            list.style.display = 'none';
        }
    };

    input.addEventListener('input', handleInput);
    input.addEventListener('focus', () => {
        if (input.value.trim()) handleInput();
    });

    input.addEventListener('blur', () => {
        setTimeout(() => {
            list.style.display = 'none';
        }, 200);
    });
}

// ==========================================
// UI Helpers
// ==========================================
function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) {
        if (toastInfo) {
            toastInfo.textContent = message;
            toastInfo.classList.add('show');
            setTimeout(() => toastInfo.classList.remove('show'), 3000);
        }
        return;
    }

    // Auto-detect type if not explicitly passed
    let toastType = type;
    const lower = String(message).toLowerCase();
    if (type === 'info') {
        if (lower.includes('error') || lower.includes('failed') || lower.includes('invalid') || lower.includes('denied') || lower.includes('short')) {
            toastType = 'error';
        } else if (lower.includes('success') || lower.includes('saved') || lower.includes('created') || lower.includes('restored') || lower.includes('logged in')) {
            toastType = 'success';
        } else if (lower.includes('warning') || lower.includes('caution') || lower.includes('refreshing')) {
            toastType = 'warning';
        }
    }

    const toastItem = document.createElement('div');
    toastItem.className = `toast-item toast-${toastType}`;

    let iconSvg = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';
    if (toastType === 'success') iconSvg = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
    else if (toastType === 'error') iconSvg = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
    else if (toastType === 'warning') iconSvg = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';

    toastItem.innerHTML = `
        <div style="display:flex; align-items:center; gap:8px;">
            <span style="display:inline-flex; align-items:center; flex-shrink:0;">${iconSvg}</span>
            <span>${escapeHTML(String(message).replace(/!+$/, ''))}</span>
        </div>
        <button class="toast-close" aria-label="Dismiss">&times;</button>
    `;

    const closeBtn = toastItem.querySelector('.toast-close');
    if (closeBtn) {
        closeBtn.onclick = () => {
            toastItem.style.opacity = '0';
            toastItem.style.transform = 'translateY(8px)';
            setTimeout(() => toastItem.remove(), 250);
        };
    }

    container.appendChild(toastItem);

    setTimeout(() => {
        if (toastItem.parentNode) {
            toastItem.style.opacity = '0';
            toastItem.style.transform = 'translateY(8px)';
            setTimeout(() => toastItem.remove(), 250);
        }
    }, 3800);
}

// Simple HTML escaper to prevent XSS
function escapeHTML(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

// ==========================================
// Form & Tags Helpers
// ==========================================
function startEditMode(id) {
    const book = books.find(b => b.id === id);
    if (!book) return;

    isEditing = true;
    editBookId.value = id;

    // Switch to Add/Edit tab without wiping edit state
    suppressNextAddTabReset = true;
    tabBtns[1].click();

    // Update UI elements
    formTitle.textContent = 'Edit Book';
    formSubtitle.textContent = 'Update the details of the selected book.';
    formSubmitBtn.textContent = 'Update Book';
    formCancelBtn.style.display = 'inline-block';

    // Show delete button if enabled and logged in
    const deleteBtn = document.getElementById('delete-book-btn');
    if (deleteBtn) {
        if (currentSettings.enableDelete && currentUser) {
            deleteBtn.classList.remove('hidden');
        } else {
            deleteBtn.classList.add('hidden');
        }
    }

    // Populate fields
    document.getElementById('book-name').value = book.name || '';
    document.getElementById('book-sinhala-name').value = book.sinhalaName || '';
    document.getElementById('book-author').value = book.author || '';
    document.getElementById('book-author-sinhala').value = book.authorSinhala || '';
    document.getElementById('book-translator').value = book.translator || '';
    document.getElementById('book-translator-sinhala').value = book.translatorSinhala || '';
    document.getElementById('book-language').value = book.language || '';
    document.getElementById('book-category').value = book.category || '';

    // Populate series & tags
    const rawTags = book.tags || [];
    const seriesTag = rawTags.find(t => t.toLowerCase().startsWith('series:'));
    const seriesInput = document.getElementById('book-series');
    const volumeInput = document.getElementById('book-volume');
    if (seriesInput && volumeInput) {
        if (seriesTag) {
            const rawVal = seriesTag.replace(/^series:/i, '').trim();
            const match = rawVal.match(/^(.*?)\s*#(\d+)$/);
            if (match) {
                seriesInput.value = match[1].trim();
                volumeInput.value = match[2];
            } else {
                seriesInput.value = rawVal;
                volumeInput.value = '';
            }
        } else {
            seriesInput.value = '';
            volumeInput.value = '';
        }
    }

    currentTags = rawTags.filter(t => !t.toLowerCase().startsWith('series:'));
    renderTags();
    isBookFormDirty = false;

    // Feature 19: Lending History per Book
    const historySection = document.getElementById('lending-history-section');
    const historyContainer = document.getElementById('lending-history-container');
    if (historySection && historyContainer) {
        const thisBookLendings = lendings.filter(l =>
            l.books && l.books.some(b => String(b.id) === String(id))
        ).sort((a, b) => new Date(b.created_at || b.createdAt || b.lendDate || 0) - new Date(a.created_at || a.createdAt || a.lendDate || 0));

        if (thisBookLendings.length > 0) {
            historySection.style.display = 'block';
            historyContainer.innerHTML = thisBookLendings.map(l => {
                const lBook = l.books.find(b => String(b.id) === String(id));
                const isReturned = l.status === 'returned' || (lBook && lBook.returned);
                const returnedStatusHtml = isReturned
                    ? `<span style="font-size:0.8rem; color:var(--accent-primary);">Returned ${lBook && lBook.returnDate ? lBook.returnDate : ''}</span>`
                    : `<span style="font-size:0.8rem; color:#f59e0b; font-weight:600;">Currently Borrowed</span>`;
                const dateStr = (l.created_at || l.createdAt || l.lendDate || '').split('T')[0];
                return `
                        <div style="display:flex; justify-content:space-between; align-items:center; padding:0.5rem; background:var(--surface); border-bottom:1px solid var(--border-color); font-size:0.9rem;">
                            <div>
                                <strong style="display:block;">${escapeHTML(l.borrower)}</strong>
                                <span style="font-size:0.8rem; color:var(--text-secondary);">${dateStr}</span>
                            </div>
                            <div style="text-align:right;">
                                ${returnedStatusHtml}
                            </div>
                        </div>
                    `;
            }).join('');
        } else {
            historySection.style.display = 'none';
            historyContainer.innerHTML = '';
        }
    }
}
window.startEditMode = startEditMode;

function resetForm() {
    addBookForm.reset();
    isEditing = false;
    editBookId.value = '';
    const historyContainer = document.getElementById('lending-history-container');
    const historySection = document.getElementById('lending-history-section');
    if (historyContainer) historyContainer.innerHTML = '';
    if (historySection) historySection.style.display = 'none';

    formTitle.textContent = 'Add to Library';
    formSubtitle.textContent = 'Enter the details of the new book. Fields with suggestions will auto-complete as you type.';
    formSubmitBtn.textContent = 'Save Book';
    formCancelBtn.style.display = 'none';

    currentTags = [];
    renderTags();
    isBookFormDirty = false;

    const seriesInput = document.getElementById('book-series');
    const volumeInput = document.getElementById('book-volume');
    if (seriesInput) seriesInput.value = '';
    if (volumeInput) volumeInput.value = '';

    // Hide delete button
    const deleteBtn = document.getElementById('delete-book-btn');
    if (deleteBtn) deleteBtn.classList.add('hidden');
}

function addTag(tag) {
    const cleanTag = tag.trim().toLowerCase();
    if (cleanTag && !currentTags.includes(cleanTag)) {
        currentTags.push(cleanTag);
        renderTags();
    }
    tagsInput.value = '';
}

function removeTag(index) {
    currentTags.splice(index, 1);
    renderTags();
}

function renderTags() {
    // Remove all existing tag chips except the input
    const chips = tagsWrapper.querySelectorAll('.tag-chip');
    chips.forEach(chip => chip.remove());

    // Insert new tags before the input
    currentTags.forEach((tag, index) => {
        const span = document.createElement('span');
        span.className = 'tag-chip';
        span.innerHTML = `
            ${escapeHTML(tag)}
            <button type="button" class="tag-remove" data-index="${index}" aria-label="Remove tag">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>
        `;
        tagsWrapper.insertBefore(span, tagsInput);
    });

    // Reattach event listeners to new remove buttons
    tagsWrapper.querySelectorAll('.tag-remove').forEach(btn => {
        btn.addEventListener('click', (e) => {
            // prevent form submission
            e.preventDefault();
            e.stopPropagation();
            removeTag(parseInt(btn.dataset.index, 10));
        });
    });
}

// ==========================================
// Clickable Authors & Translators
// ==========================================
window.searchByCreator = function (name) {
    if (!name) return;

    // Switch to books tab
    const booksTab = document.querySelector('.tab-btn[data-target="view-books"]');
    if (booksTab) booksTab.click();

    // Set search and trigger filter
    const globalSearch = document.getElementById('global-search');
    if (globalSearch) {
        globalSearch.value = name;
        applyFilters();
    }

    // Scroll to top of catalog
    const controls = document.querySelector('.catalog-controls');
    if (controls) controls.scrollIntoView({ behavior: 'smooth' });
};

// ==========================================
// CSV Export Logic
// ==========================================
function exportToCsv() {
    if (filteredBooks.length === 0) {
        showToast("No data to export!");
        return;
    }

    const headers = ["ID", "Name", "Sinhala Name", "Author", "Author Sinhala Name", "Translator", "Translator Sinhala Name", "Language", "Category", "Tags"];

    const escapeCsv = (val) => {
        if (!val) return '""';
        const str = String(val).replace(/"/g, '""');
        return `"${str}"`;
    };

    const rows = filteredBooks.map(book => {
        return [
            book.id,
            escapeCsv(book.name),
            escapeCsv(book.sinhalaName || ''),
            escapeCsv(book.author),
            escapeCsv(book.authorSinhala || ''),
            escapeCsv(book.translator || ''),
            escapeCsv(book.translatorSinhala || ''),
            escapeCsv(book.language),
            escapeCsv(book.category),
            escapeCsv((book.tags || []).join(', '))
        ].join(',');
    });

    const csvContent = "\uFEFF" + [
        headers.join(','),
        ...rows
    ].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const now = new Date();
    const dt = now.toISOString().replace(/T/, '_').replace(/\..+/, '').replace(/:/g, '-');

    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `mimir_library_export_${dt}.csv`);
    link.style.visibility = 'hidden';

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    showToast("Exported to CSV successfully!");
}

// ==========================================
// CSV Import Logic
// ==========================================
function handleCsvImport(e) {
    const file = e.target.files[0];
    if (!file) return;
    if (!currentUser) {
        showToast("Login required to import CSV.");
        if (typeof toggleLoginModal === 'function') toggleLoginModal(true);
        return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
        const text = event.target.result;
        await parseCsvData(text);
        // Reset the file input so the same file can be imported again if needed
        importCsvFile.value = '';
    };
    reader.onerror = () => {
        showToast("Error reading the file.");
    };
    reader.readAsText(file);
}

async function parseCsvData(csvText) {
    try {
        const lines = csvText.split(/\r?\n/).filter(line => line.trim() !== '');
        if (lines.length < 2) {
            showToast("The CSV file appears to be empty or has no data rows.");
            return;
        }

        const headers = parseCsvTokens(lines[0]).map(h => h.trim().replace(/^"|"$/g, '').toLowerCase());

        const categoryIndex = headers.indexOf('category') !== -1 ? headers.indexOf('category') : headers.indexOf('categoery');

        // Ensure required headers exist
        if (!headers.includes('name') || !headers.includes('author')) {
            showToast("CSV must at least have 'Name' and 'Author' columns.");
            return;
        }

        const newBooks = [];
        let maxId = 0;

        // Parse rows using shared RFC4180-compatible CSV token parser
        for (let i = 1; i < lines.length; i++) {
            const rowData = parseCsvTokens(lines[i]);
            const bookRecord = {};

            headers.forEach((header, index) => {
                bookRecord[header] = rowData[index] || '';
            });

            // Clean names to prevent duplicates from leading/trailing spaces
            let authorName = (bookRecord.author || '').trim();
            let translatorName = (bookRecord.translator || '').trim();
            const rawId = bookRecord.id ? parseInt(bookRecord.id, 10) : 0;

            const parsedBook = {
                id: Number.isInteger(rawId) && rawId > 0 ? rawId : 0,
                name: (bookRecord.name || '').trim(),
                sinhalaName: (bookRecord['sinhala name'] || bookRecord['sinhala_name'] || bookRecord['sinhalaname'] || '').trim(),
                author: authorName,
                authorSinhala: (bookRecord['author sinhala name'] || bookRecord['author_sinhala_name'] || bookRecord['authorsinhalaname'] || '').trim(),
                translator: translatorName,
                translatorSinhala: (bookRecord['translator sinhala name'] || bookRecord['translator_sinhala_name'] || bookRecord['translatorsinhalaname'] || '').trim(),
                language: bookRecord.language || 'Other',
                category: categoryIndex !== -1 ? (rowData[categoryIndex] || 'Other') : 'Other',
                tags: bookRecord.tags ? bookRecord.tags.split(/[;,]/).map(t => t.trim()).filter(t => t) : []
            };

            if (parsedBook.id > maxId) maxId = parsedBook.id;
            newBooks.push(parsedBook);
        }

        // Assign unique IDs to missing or duplicate records so Postgres upsert won't fail
        const seenIds = new Set();
        newBooks.forEach(b => {
            if (!b.id || seenIds.has(b.id)) {
                maxId++;
                b.id = maxId;
            }
            seenIds.add(b.id);
        });

        if (!confirm(`You are about to import ${newBooks.length} books. This will REPLACE your existing book database.\n\nDo you want to proceed?`)) {
            showToast("Import cancelled.");
            return;
        }

        const prevBooks = [...books];
        books = newBooks;

        // Clear obsolete rows in Supabase when replacing database
        try {
            const { error: delError } = await supabase.from('books').delete().neq('id', 0);
            if (delError) throw delError;
        } catch (delErr) {
            console.warn("Could not clear existing books before import:", delErr);
        }

        const success = await saveData();
        if (!success) {
            books = prevBooks;
            showToast("Failed to save imported books to the cloud. Existing catalog restored.");
            return;
        }

        populateFilterDropdowns();
        renderBooks();

        showToast(`Successfully imported ${books.length} books!`);
        logActivity('book:import', `Imported ${books.length} books from CSV`);

    } catch (error) {
        console.error("CSV Parse Error", error);
        showToast("Failed to parse CSV file.");
    }
}

// ==========================================
// Statistics & Charts
// ==========================================
let categoryChartInstance = null;
let languageChartInstance = null;

function renderStats() {
    const totalBooks = books.length;

    // Total Authors
    const authors = new Set(books.map(b => b.author).filter(b => b));
    const totalAuthors = authors.size;

    // Total Translators
    const translators = new Set(books.map(b => b.translator).filter(b => b));
    const totalTranslators = translators.size;

    // Total Tags
    const allTags = new Set();
    books.forEach(b => {
        if (b.tags && Array.isArray(b.tags)) {
            b.tags.forEach(t => allTags.add(t));
        }
    });
    const totalTags = allTags.size;

    // Update DOM texts
    document.getElementById('stat-total-books').textContent = totalBooks;
    document.getElementById('stat-total-authors').textContent = totalAuthors;
    const translatorEl = document.getElementById('stat-total-translators');
    if (translatorEl) translatorEl.textContent = totalTranslators;
    document.getElementById('stat-total-tags').textContent = totalTags;

    // Chart Data Generation
    const catCounts = {};
    const langCounts = {};

    books.forEach(b => {
        catCounts[b.category] = (catCounts[b.category] || 0) + 1;
        langCounts[b.language] = (langCounts[b.language] || 0) + 1;
    });

    // Theme Colors for charts — Paper & Ink ramp led by accent
    const textColor = getComputedStyle(document.documentElement).getPropertyValue('--text-primary').trim();
    const surfaceColor = getComputedStyle(document.documentElement).getPropertyValue('--bg-color').trim();
    const accentMain = getComputedStyle(document.documentElement).getPropertyValue('--accent-primary').trim() || '#8a5a44';
    const palette = [accentMain, '#a67b66', '#6b635e', '#b59e8d', '#8c837c', '#d1bfae', '#4a4440', '#c2a895'];

    // Charts
    if (typeof Chart !== 'undefined') {
        const catCanvas = document.getElementById('categoryChart');
        if (catCanvas) {
            const catCtx = catCanvas.getContext('2d');
            if (categoryChartInstance) categoryChartInstance.destroy();

            categoryChartInstance = new Chart(catCtx, {
                type: 'pie',
                data: {
                    labels: Object.keys(catCounts),
                    datasets: [{
                        data: Object.values(catCounts),
                        backgroundColor: palette,
                        borderWidth: 2,
                        borderColor: surfaceColor
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { position: 'right', labels: { color: textColor, font: { family: 'Inter' } } }
                    }
                }
            });
        }

        const langCanvas = document.getElementById('languageChart');
        if (langCanvas) {
            const langCtx = langCanvas.getContext('2d');
            if (languageChartInstance) languageChartInstance.destroy();

            languageChartInstance = new Chart(langCtx, {
                type: 'doughnut',
                data: {
                    labels: Object.keys(langCounts),
                    datasets: [{
                        data: Object.values(langCounts),
                        backgroundColor: palette.slice().reverse(),
                        borderWidth: 2,
                        borderColor: surfaceColor
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { position: 'right', labels: { color: textColor, font: { family: 'Inter' } } }
                    }
                }
            });
        }
    }

    // Top 20 leaderboards
    renderLeaderboard('stat-authors-list', 'author', 15);
    renderLeaderboard('stat-translators-list', 'translator', 15);

    // Feature 25: Borrower Leaderboard
    renderBorrowerLeaderboard();

    // Lending Stats
    renderLendingSummaryStats();

    // Annual Library Summary
    if (typeof renderYearInReview === 'function') renderYearInReview();
}

function renderBorrowerLeaderboard() {
    const listEl = document.getElementById('stat-borrowers-list');
    if (!listEl) return;

    // Count how many total books each borrower has borrowed over all time
    const borrowCounts = {};
    lendings.forEach(l => {
        if (!l.borrower) return;
        const count = Array.isArray(l.books) ? l.books.length : 0;
        if (count > 0) {
            borrowCounts[l.borrower] = (borrowCounts[l.borrower] || 0) + count;
        }
    });

    const sorted = Object.entries(borrowCounts).sort((a, b) => b[1] - a[1]).slice(0, 10);

    if (sorted.length === 0) {
        listEl.innerHTML = '<p class="empty-state">No borrowers yet.</p>';
        return;
    }

    listEl.innerHTML = sorted.map((item, index) => {
        const badge = `<span class="rank-number">#${index + 1}</span>`;

        return `
            <div class="leaderboard-item" style="cursor:default;">
                <div class="leaderboard-rank">${badge}</div>
                <div class="leaderboard-name" style="color:var(--text-primary);">${escapeHTML(item[0])}</div>
                <div class="leaderboard-count">${item[1]}</div>
            </div>
        `;
    }).join('');
}

function renderTagsDirectory() {
    const container = document.getElementById('tags-directory-container');
    if (!container) return;

    const tagCounts = {};
    books.forEach(b => {
        (b.tags || []).forEach(t => {
            tagCounts[t] = (tagCounts[t] || 0) + 1;
        });
    });

    const sortedTags = Object.entries(tagCounts).sort((a, b) => b[1] - a[1]);

    if (sortedTags.length === 0) {
        container.innerHTML = '<p class="empty-state">No tags found.</p>';
        return;
    }

    container.innerHTML = `
        <div class="tags-directory-list" style="display: flex; flex-wrap: wrap; gap: 0.75rem;">
            ${sortedTags.map(([tag, count]) => `
                <span class="book-tag-chip clickable" onclick="filterByTag('${tag.replace(/'/g, "\\'")}')" style="padding: 0.5rem 1rem; font-size: 0.85rem;">
                    ${escapeHTML(tag)} <span style="opacity: 0.6; margin-left: 0.4rem; font-size: 0.7rem;">${count}</span>
                </span>
            `).join('')}
        </div>
    `;
}

// ==========================================
// People Manager
// ==========================================
let currentPeopleField = 'author';
let allPeople = [];

window.showPeopleList = function (field) {
    currentPeopleField = field;
    window.isShowingMergeSuggestions = false;
    document.getElementById('show-authors-btn').className = field === 'author' ? 'btn btn-primary' : 'btn btn-secondary';
    document.getElementById('show-translators-btn').className = field === 'translator' ? 'btn btn-primary' : 'btn btn-secondary';
    renderPeopleList();
};

window.findMergeSuggestions = function () {
    window.isShowingMergeSuggestions = true;
    renderPeopleList();
};

window.filterPeopleList = function () {
    window.isShowingMergeSuggestions = false;
    renderPeopleList();
};

function renderPeopleList(silent = false) {
    const container = document.getElementById('people-list-container');
    const searchQuery = (document.getElementById('people-search').value || '').toLowerCase().trim();

    // Gather unique people with counts and Sinhala names
    const peopleMap = {};
    books.forEach(book => {
        const name = (book[currentPeopleField] || '').trim();
        if (!name) return;
        if (!peopleMap[name]) {
            peopleMap[name] = { name, count: 0, sinhalaName: book[`${currentPeopleField}Sinhala`] || '' };
        }
        peopleMap[name].count++;
    });

    let sortedPeople = Object.values(peopleMap);

    const sortValue = document.getElementById('people-sort') ? document.getElementById('people-sort').value : 'nameAsc';
    if (sortValue === 'nameAsc') {
        sortedPeople.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sortValue === 'nameDesc') {
        sortedPeople.sort((a, b) => b.name.localeCompare(a.name));
    } else if (sortValue === 'countDesc') {
        sortedPeople.sort((a, b) => b.count - a.count);
    } else if (sortValue === 'sinAsc') {
        sortedPeople.sort((a, b) => a.sinhalaName.localeCompare(b.sinhalaName));
    }

    allPeople = sortedPeople;

    // If we're showing suggestions, filter the list to only near-duplicates
    if (window.isShowingMergeSuggestions) {
        const groups = {};
        allPeople.forEach(p => {
            const simplified = p.name.toLowerCase().replace(/[\s\.]/g, '');
            if (!groups[simplified]) groups[simplified] = [];
            groups[simplified].push(p);
        });
        const suggestionNames = new Set(Object.values(groups).filter(g => g.length > 1).flatMap(g => g.map(p => p.name)));
        allPeople = allPeople.filter(p => suggestionNames.has(p.name));

        if (!silent) {
            if (allPeople.length === 0) {
                showToast("No obvious near-duplicates found.");
                window.isShowingMergeSuggestions = false;
            } else {
                showToast(`Found ${allPeople.length} possible duplicates.`);
            }
        } else if (allPeople.length === 0) {
            window.isShowingMergeSuggestions = false;
        }
    }

    const filtered = searchQuery ? allPeople.filter(p => p.name.toLowerCase().includes(searchQuery) || p.sinhalaName.toLowerCase().includes(searchQuery)) : allPeople;

    if (filtered.length === 0) {
        container.innerHTML = `<p style="color:var(--text-secondary);">No ${currentPeopleField}s found.</p>`;
        return;
    }

    container.innerHTML = `
        <!-- Merge toolbar — shown when checkboxes are selected -->
        <div id="merge-toolbar" style="display:none; position:sticky; top:0; z-index:10; background:var(--surface-color); border:1px solid var(--border-color); border-radius:var(--radius-md); padding:0.75rem 1rem; margin-bottom:1rem; flex-wrap:wrap; gap:0.75rem; align-items:flex-end; box-shadow:var(--shadow-md);">
            <div style="flex:none; align-self:center;">
                <span id="merge-selection-label" style="font-size:0.85rem; color:var(--text-secondary);">0 selected</span>
            </div>
            <div style="flex:1; min-width:200px; display:flex; flex-direction:column; gap:0.25rem;">
                <label style="font-size:0.75rem; color:var(--text-secondary); font-weight:600;">Merged English Name</label>
                <input type="text" id="merge-correct-name" placeholder="Type the CORRECT name..."
                    style="padding:0.4rem 0.75rem; border:1px solid var(--border-color); border-radius:var(--radius-md); background:var(--surface-color); color:var(--text-primary); font-size:0.9rem;" />
            </div>
            <div style="flex:1; min-width:200px; display:flex; flex-direction:column; gap:0.25rem;">
                <label style="font-size:0.75rem; color:var(--text-secondary); font-weight:600;">Merged Sinhala Name</label>
                <input type="text" id="merge-correct-sinhala" placeholder="Type the CORRECT Sinhala name..." lang="si"
                    style="padding:0.4rem 0.75rem; border:1px solid var(--border-color); border-radius:var(--radius-md); background:var(--surface-color); color:var(--text-primary); font-size:0.9rem;" />
            </div>
            <div style="display:flex; gap:0.5rem; align-self:flex-end;">
                <button class="btn btn-primary" style="background:#c0384a; padding:0.4rem 1rem; font-size:0.85rem;" onclick="confirmCheckboxMerge()">Merge Selected</button>
                <button class="btn btn-secondary" style="padding:0.4rem 0.8rem; font-size:0.85rem;" onclick="clearPeopleSelection()">Clear</button>
            </div>
        </div>

        <div style="margin-bottom: 0.5rem; font-size: 0.8rem; color: var(--text-secondary);">
            Select rows to merge duplicates, enter the canonical names, and click <strong>Merge Selected</strong>.
        </div>

        <table class="people-table">
            <thead>
                <tr>
                    <th style="width:36px;"><input type="checkbox" id="people-select-all" onchange="toggleAllPeople(this)" title="Select all"></th>
                    <th>Name</th>
                    <th>Sinhala Name</th>
                    <th>Books</th>
                    <th>Actions</th>
                </tr>
            </thead>
            <tbody>
                ${filtered.map((p, i) => `
                <tr id="person-row-${i}">
                    <td><input type="checkbox" class="person-cb" data-name="${escapeHTML(p.name)}" onchange="updateMergeToolbar()" /></td>
                    <td>
                        <input class="people-name-input" id="person-name-${i}" value="${escapeHTML(p.name)}" type="text" placeholder="English Name" />
                    </td>
                    <td>
                        <input class="people-name-input" id="person-sinhala-name-${i}" value="${escapeHTML(p.sinhalaName)}" type="text" lang="si" placeholder="සිංහල නම" />
                    </td>
                    <td style="text-align:center;"><strong>${p.count}</strong></td>
                    <td>
                        <button type="button" class="btn btn-primary save-person-btn" style="padding:0.3rem 0.6rem; font-size:0.8rem;" data-index="${i}" data-name="${escapeHTML(p.name)}">Save</button>
                    </td>
                </tr>`).join('')}
            </tbody>
        </table>
    `;

    container.querySelectorAll('.save-person-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            savePersonRow(parseInt(btn.dataset.index, 10), btn.dataset.name);
        });
    });
}

window.renderPeopleList = renderPeopleList;

window.savePersonRow = async function (index, originalName) {
    if (!currentUser) {
        showToast("Login required to edit people.");
        if (typeof toggleLoginModal === 'function') toggleLoginModal(true);
        return;
    }
    // Find Sinhala name field key
    const sinhalaKey = `${currentPeopleField}Sinhala`;
    const newName = document.getElementById(`person-name-${index}`).value.trim();
    const newSinhalaName = document.getElementById(`person-sinhala-name-${index}`).value.trim();

    if (!newName) {
        showToast("English name cannot be empty.");
        return;
    }

    let updated = 0;
    books.forEach(book => {
        if ((book[currentPeopleField] || '').trim() === originalName) {
            book[currentPeopleField] = newName;
            book[sinhalaKey] = newSinhalaName;
            updated++;
        }
    });

    if (updated > 0) {
        await saveData();
        logActivity('book:edit', `Updated ${currentPeopleField} "${originalName}" → "${newName}" (${updated} books)`);
        showToast(`Updated ${updated} book(s) to "${newName}"`);
        renderPeopleList();
        populateFilterDropdowns();
        renderBooks();
    } else {
        showToast('No books found for that person to update.');
    }
};

// ==========================================
// Browse by Tag / Category Links
// ==========================================
window.filterByTag = function (tag) {
    if (!globalSearch) return;
    globalSearch.value = tag;
    // Switch to collection view if not already there
    const collectionTab = document.querySelector('.tab-btn[data-target="view-books"]');
    if (collectionTab) collectionTab.click();
    applyFilters();
    showToast(`Filtering by tag: ${tag}`);
};

window.filterByCategory = function (category) {
    if (!filterCategory) return;
    filterCategory.value = category;
    // Clear search to focus on category
    if (globalSearch) globalSearch.value = '';
    // Switch to collection view if not already there
    const collectionTab = document.querySelector('.tab-btn[data-target="view-books"]');
    if (collectionTab) collectionTab.click();
    applyFilters();
    showToast(`Filtering by category: ${category}`);
};

// ==========================================
// People Manager — Checkbox Merge
// ==========================================
window.updateMergeToolbar = function () {
    const checked = document.querySelectorAll('.person-cb:checked');
    const toolbar = document.getElementById('merge-toolbar');
    const label = document.getElementById('merge-selection-label');
    if (!toolbar) return;
    if (checked.length > 0) {
        toolbar.style.display = 'flex';
        label.textContent = `${checked.length} selected`;
    } else {
        toolbar.style.display = 'none';
    }
};

window.toggleAllPeople = function (masterCb) {
    document.querySelectorAll('.person-cb').forEach(cb => cb.checked = masterCb.checked);
    window.updateMergeToolbar();
};

window.clearPeopleSelection = function () {
    document.querySelectorAll('.person-cb').forEach(cb => cb.checked = false);
    const selectAll = document.getElementById('people-select-all');
    if (selectAll) selectAll.checked = false;
    window.updateMergeToolbar();
};

window.confirmCheckboxMerge = async function () {
    if (!currentUser) {
        showToast("Login required to merge people.");
        if (typeof toggleLoginModal === 'function') toggleLoginModal(true);
        return;
    }
    const correctName = (document.getElementById('merge-correct-name').value || '').trim();
    const correctSinhala = (document.getElementById('merge-correct-sinhala').value || '').trim();

    if (!correctName) {
        showToast('Please type the correct English name to merge into.');
        return;
    }

    const selectedNames = [...document.querySelectorAll('.person-cb:checked')].map(cb => cb.dataset.name);
    if (selectedNames.length === 0) {
        showToast('No rows selected.');
        return;
    }

    const sinhalaKey = `${currentPeopleField}Sinhala`;
    let totalMerged = 0;

    books.forEach(book => {
        if (selectedNames.includes((book[currentPeopleField] || '').trim())) {
            book[currentPeopleField] = correctName;
            book[sinhalaKey] = correctSinhala;
            totalMerged++;
        }
    });

    if (totalMerged === 0) {
        showToast('Nothing to merge.');
        return;
    }

    await saveData();
    logActivity('book:edit', `Merged ${selectedNames.length} ${currentPeopleField} names → "${correctName}" (${totalMerged} books)`);
    showToast(`Merged ${totalMerged} book(s) to "${correctName}"`);
    renderPeopleList(true);
    populateFilterDropdowns();
    applyFilters();
};

// ==========================================
// Stats Leaderboards
// ==========================================
function renderLeaderboard(containerId, field, topN = 15) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const counts = {};
    books.forEach(book => {
        const name = (book[field] || '').trim();
        if (name) counts[name] = (counts[name] || 0) + 1;
    });

    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, topN);
    if (sorted.length === 0) { container.innerHTML = '<p style="color:var(--text-secondary)">No data.</p>'; return; }

    const max = sorted[0][1];
    container.innerHTML = sorted.map(([name, count], i) => `
        <div class="stat-leaderboard-row" style="cursor:pointer;" onclick="searchByCreator('${name.replace(/'/g, "\\'")}')" title="Click to filter by ${escapeHTML(name)}">
            <span class="stat-leaderboard-rank">${i + 1}.</span>
            <span class="stat-leaderboard-name" title="${escapeHTML(name)}">${escapeHTML(name)}</span>
            <div class="stat-leaderboard-bar-wrap">
                <div class="stat-leaderboard-bar" style="width:${Math.round((count / max) * 100)}%"></div>
            </div>
            <span class="stat-leaderboard-count">${count}</span>
        </div>
    `).join('');
}

// ==========================================
// Settings Manager
// ==========================================
const THEMES = [
    { id: 'light', name: 'Mimir Light', bg: '#fcfaf8', surface: '#ffffff', accent: '#8a5a44' },
    { id: 'dark', name: 'Midnight Dark', bg: '#1a1817', surface: '#242120', accent: '#c28b72' },
    { id: 'sepia', name: 'Antique Sepia', bg: '#f4ecd8', surface: '#e9dec1', accent: '#a65d3b' },
    { id: 'nord', name: 'Nordic Frost', bg: '#2e3440', surface: '#3b4252', accent: '#88c0d0' },
    { id: 'forest', name: 'Emerald Forest', bg: '#1b2b1f', surface: '#243328', accent: '#56a85f' },
    { id: 'ocean', name: 'Deep Ocean', bg: '#0d1b2a', surface: '#152233', accent: '#4d9de0' },
    { id: 'crimson', name: 'Velvet Crimson', bg: '#1c0f12', surface: '#2b1519', accent: '#c0384a' },
    { id: 'purple', name: 'Purple Night', bg: '#130d1f', surface: '#1e1430', accent: '#9d62d9' },
    { id: 'rosegold', name: 'Sakura Blossom', bg: '#fff5f7', surface: '#ffffff', accent: '#c96b7e' },
    { id: 'cyber', name: 'Cyberpunk', bg: '#000000', surface: '#121212', accent: '#f72585' },
    { id: 'oasis', name: 'Desert Oasis', bg: '#e9edc9', surface: '#fefae0', accent: '#2a9d8f' },
    { id: 'solarized', name: 'Solarized', bg: '#002b36', surface: '#073642', accent: '#268bd2' },
    { id: 'dracula', name: 'Dracula', bg: '#282a36', surface: '#363948', accent: '#ff79c6' },
    { id: 'tokyo', name: 'Tokyo Night', bg: '#1a1b2e', surface: '#24253d', accent: '#7aa2f7' },
    { id: 'lavender', name: 'Lavender Mist', bg: '#f8f8ff', surface: '#ffffff', accent: '#9370db' },
    { id: 'copper', name: 'Copper Slate', bg: '#1c1c1c', surface: '#262626', accent: '#b87333' },
    { id: 'teal-dark', name: 'Deep Teal', bg: '#001219', surface: '#002129', accent: '#94d2bd' },
    { id: 'ruby', name: 'Royal Ruby', bg: '#1a0500', surface: '#2a0800', accent: '#d00000' },
    { id: 'slate-blue', name: 'Slate Blue', bg: '#1e293b', surface: '#334155', accent: '#38bdf8' },
    { id: 'gold-knight', name: 'Golden Knight', bg: '#1a1817', surface: '#242120', accent: '#d4af37' },
    { id: 'mint-fresh', name: 'Mint Fresh', bg: '#f0fff4', surface: '#ffffff', accent: '#3eb489' },
    { id: 'coffee-break', name: 'Coffee Break', bg: '#302b27', surface: '#3d3632', accent: '#a67c52' },
    { id: 'void', name: 'Eternal Void', bg: '#050505', surface: '#111111', accent: '#6366f1' },
    { id: 'neon', name: 'Neon Cyber', bg: '#0d0221', surface: '#1a0633', accent: '#00ff41' },
];

const FONTS = [
    // DEPRECATED: themes array merged into THEMES constant at line ~1500
    { family: 'Roboto', name: 'Roboto', preview: 'Aa' },
    { family: 'Lato', name: 'Lato', preview: 'Aa' },
    { family: 'Open Sans', name: 'Open Sans', preview: 'Aa' },
    { family: 'Poppins', name: 'Poppins', preview: 'Aa' },
    { family: 'Outfit', name: 'Outfit', preview: 'Aa' },
    { family: 'Nunito', name: 'Nunito', preview: 'Aa' },
    { family: 'Merriweather', name: 'Merriweather', preview: 'Ag' },
    { family: 'Source Serif 4', name: 'Source Serif', preview: 'Ag' },
    { family: 'Playfair Display', name: 'Playfair', preview: 'Ag' },
    { family: 'Crimson Pro', name: 'Crimson Pro', preview: 'Ag' },
    { family: 'IBM Plex Sans', name: 'IBM Plex Sans', preview: 'Aa' },
    { family: 'DM Sans', name: 'DM Sans', preview: 'Aa' },
    { family: 'Work Sans', name: 'Work Sans', preview: 'Aa' },
    { family: 'Josefin Sans', name: 'Josefin Sans', preview: 'Aa' },
    { family: 'Quicksand', name: 'Quicksand', preview: 'Aa' },
    { family: 'Cabin', name: 'Cabin', preview: 'Aa' },
    { family: 'Raleway', name: 'Raleway', preview: 'Aa' },
    { family: 'Montserrat', name: 'Montserrat', preview: 'Aa' },
    { family: 'Noto Sans Sinhala', name: 'Noto Sinhala', preview: 'අ ශ් ම' },
];

let currentSettings = {
    theme: 'light',
    font: 'Inter',
    categoryColors: false,
    enableDelete: false,
    bilingualPrecedence: 'eng-first'
};

function loadSettings() {
    try {
        const saved = JSON.parse(localStorage.getItem('mimirSettings') || '{}');
        currentSettings = { ...currentSettings, ...saved };
    } catch (e) { /* ignore */ }
}

function saveSettings() {
    localStorage.setItem('mimirSettings', JSON.stringify(currentSettings));
}

function applySettings() {
    document.documentElement.setAttribute('data-theme', currentSettings.theme);
    loadGoogleFont(currentSettings.font);
    document.body.style.setProperty('--font-body', `'${currentSettings.font}', sans-serif`);
    if (currentSettings.categoryColors) {
        document.body.classList.add('category-colors-on');
    } else {
        document.body.classList.remove('category-colors-on');
    }
    // Apply saved font sizes
    const propMap = {
        idSize: '--user-id-size',
        titleSize: '--user-title-size',
        sinhalaSize: '--user-sinhala-size',
        authorSize: '--user-author-size',
        authorSinSize: '--user-author-sin-size',
        translatorSize: '--user-translator-size',
        translatorSinSize: '--user-translator-sin-size',
    };
    const defaults = { idSize: 15, titleSize: 18, sinhalaSize: 17, authorSize: 14, authorSinSize: 14, translatorSize: 13, translatorSinSize: 13 };
    Object.entries(propMap).forEach(([key, prop]) => {
        const val = currentSettings[key] || defaults[key];
        document.documentElement.style.setProperty(prop, `${val}px`);
    });

    // Sync Bilingual Precedence (Item 9)
    const engRadio = document.getElementById('bilingual-eng-first');
    const sinRadio = document.getElementById('bilingual-sin-first');
    if (engRadio && sinRadio) {
        if (currentSettings.bilingualPrecedence === 'sin-first') {
            sinRadio.checked = true;
        } else {
            engRadio.checked = true;
        }
    }

    // Populate default theme select
    const defaultThemeSelect = document.getElementById('default-theme-select');
    if (defaultThemeSelect) {
        defaultThemeSelect.innerHTML = THEMES.map(t =>
            `<option value="${t.id}" ${t.id === (currentSettings.defaultTheme || 'light') ? 'selected' : ''}>${t.name}</option>`
        ).join('');
    }
}

window.setTheme = function (themeId) {
    currentSettings.theme = themeId;
    saveSettings();
    applySettings();
    // Update active swatch
    document.querySelectorAll('.theme-swatch').forEach(el => {
        el.classList.toggle('active', el.dataset.theme === themeId);
    });
};

window.setFont = function (fontFamily) {
    currentSettings.font = fontFamily;
    saveSettings();
    // Load font from Google Fonts lazily
    loadGoogleFont(fontFamily);
    document.body.style.setProperty('--font-body', `'${fontFamily}', sans-serif`);
    // Update active font card
    document.querySelectorAll('.font-card').forEach(el => {
        el.classList.toggle('active', el.dataset.font === fontFamily);
    });
};

window.toggleCategoryColors = function (on) {
    currentSettings.categoryColors = on;
    saveSettings();
    applySettings();
    document.getElementById('cat-colors-label').textContent = on ? 'On' : 'Off';
};

function loadGoogleFont(family) {
    const id = `gf-${family.replace(/\s+/g, '-')}`;
    if (document.getElementById(id)) return; // already loaded
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    const encoded = encodeURIComponent(family + ':wght@300;400;500;600;700');
    link.href = `https://fonts.googleapis.com/css2?family=${encoded}&display=swap`;
    document.head.appendChild(link);
}

function initSettings() {
    const saved = localStorage.getItem('mimirSettings');
    if (saved) {
        try {
            currentSettings = JSON.parse(saved);
        } catch (e) {
            console.error("Failed to parse settings:", e);
        }
    }
    // Sync with individual legacy storage items if present
    const legacyTheme = localStorage.getItem('mimir_theme');
    if (legacyTheme && !currentSettings.theme) currentSettings.theme = legacyTheme;
}

function renderSettingsPage() {
    const swatchGrid = document.getElementById('theme-swatch-grid');
    if (swatchGrid) {
        swatchGrid.innerHTML = THEMES.map(t => `
            <div class="theme-swatch${currentSettings.theme === t.id ? ' active' : ''}" data-theme="${t.id}" onclick="setTheme('${t.id}')">
                <div class="theme-swatch-preview" style="background:${t.bg};">
                    <div class="swatch-dot" style="background:${t.accent};"></div>
                    <div class="swatch-dot" style="background:${t.surface}; border:1px solid ${t.accent}44;"></div>
                </div>
                <div class="theme-swatch-name" style="background:${t.surface}; color:${t.accent};">${t.name}</div>
            </div>
        `).join('');
    }

    // Font cards
    const fontGrid = document.getElementById('font-card-grid');
    if (fontGrid) {
        fontGrid.innerHTML = FONTS.map(f => {
            loadGoogleFont(f.family);
            return `
            <div class="font-card${currentSettings.font === f.family ? ' active' : ''}" data-font="${f.family}" onclick="setFont('${f.family}')">
                <div class="font-card-preview" style="font-family:'${f.family}', sans-serif;">${f.preview}</div>
                <div class="font-card-name">${f.name}</div>
            </div>`;
        }).join('');
    }

    // Settings listeners (Search, Deletion, etc.)
    const toggle = document.getElementById('enable-delete-toggle');
    if (toggle) {
        toggle.checked = currentSettings.enableDelete;
        document.getElementById('enable-delete-label').textContent = currentSettings.enableDelete ? "Enabled" : "Disabled";
    }

    // Sync sliders for font sizes
    const types = ['id', 'title', 'sinhala', 'author', 'authorSin', 'translator', 'translatorSin'];
    types.forEach(type => {
        const key = FONT_SIZE_KEY_MAP[type];
        const val = currentSettings[key] || DEFAULT_FONT_SIZES[key];
        const slider = document.getElementById(`slider-${type}-size`);
        const label = document.getElementById(`lbl-${type}-size`);
        if (slider) slider.value = val;
        if (label) label.textContent = `${val}px`;
    });
}

// Settings Event Listeners
document.querySelectorAll('.tab-btn[data-target="view-settings"]').forEach(btn => {
    btn.addEventListener('click', () => renderSettingsPage());
});

// Call settings init on startup
initSettings();

// ==========================================
// Font Size Adjuster
// ==========================================
const DEFAULT_FONT_SIZES = {
    idSize: 15,
    titleSize: 18,
    sinhalaSize: 17,
    authorSize: 14,
    authorSinSize: 14,
    translatorSize: 13,
    translatorSinSize: 13,
};

const FONT_SIZE_PROPS = {
    idSize: '--user-id-size',
    titleSize: '--user-title-size',
    sinhalaSize: '--user-sinhala-size',
    authorSize: '--user-author-size',
    authorSinSize: '--user-author-sin-size',
    translatorSize: '--user-translator-size',
    translatorSinSize: '--user-translator-sin-size',
};

const FONT_SIZE_KEY_MAP = {
    id: 'idSize',
    title: 'titleSize',
    sinhala: 'sinhalaSize',
    author: 'authorSize',
    authorSin: 'authorSinSize',
    translator: 'translatorSize',
    translatorSin: 'translatorSinSize',
};

window.updateFontSize = function (type, pxVal) {
    const key = FONT_SIZE_KEY_MAP[type];
    const prop = FONT_SIZE_PROPS[key];
    const px = parseInt(pxVal, 10);
    document.documentElement.style.setProperty(prop, `${px}px`);
    currentSettings[key] = px;
    saveSettings();
    // Update label
    const label = document.getElementById(`lbl-${type}-size`);
    if (label) label.textContent = `${px}px`;
};

window.setBilingualPrecedence = function (val) {
    currentSettings.bilingualPrecedence = val;
    saveSettings();
    renderPage();
    showToast(`Display order: ${val === 'sin-first' ? 'Sinhala first' : 'English first'}`);
};

// --- Library Management ---

window.toggleEnableDelete = function (enabled) {
    if (enabled && !currentUser) {
        showToast("Access Denied: Please login to enable deletion.");
        document.getElementById('enable-delete-toggle').checked = false;
        return;
    }
    currentSettings.enableDelete = enabled;
    saveSettings();
    document.getElementById('enable-delete-label').textContent = enabled ? "Enabled" : "Disabled";
    showToast(`Book deletion ${enabled ? 'enabled' : 'disabled'}.`);

    // If currently editing, update the delete button visibility
    const deleteBtn = document.getElementById('delete-book-btn');
    if (deleteBtn) {
        if (isEditing && enabled && currentUser) {
            deleteBtn.classList.remove('hidden');
        } else {
            deleteBtn.classList.add('hidden');
        }
    }
}

async function deleteBook() {
    const id = parseInt(document.getElementById('edit-book-id').value, 10);
    const book = books.find(b => b.id === id);

    if (!book) return;
    if (!currentUser) return showToast("Login required to delete.");
    if (!currentSettings.enableDelete) return showToast("Deletion is disabled in settings.");

    if (confirm(`Are you sure you want to delete "${book.name || 'this book'}" permanently?`)) {
        try {
            const { error } = await supabase.from('books').delete().eq('id', id);
            if (error) throw error;
            books = books.filter(b => b.id !== id);
            saveToLocalStorage();
            logActivity('book:delete', `Deleted book "${book.name}" (ID: ${id})`);
            showToast("Book deleted successfully.");
            resetForm();
            populateFilterDropdowns();
            renderBooks();
            tabBtns[0].click();
        } catch (error) {
            console.error("Error deleting book:", error);
            showToast("Failed to delete book.");
        }
    }
}

window.flushAllBooks = async function () {
    if (!currentUser) return showToast('Login required.');
    if (!document.body.classList.contains('is-admin')) return showToast('Admin access required.');

    if (!confirm('Warning: This will permanently delete all books from the collection.\n\nLending records will not be affected.\n\nProceed?')) return;
    if (!confirm('Final confirmation: This action cannot be undone.\n\nProceed to delete all books?')) return;

    try {
        showToast('Flushing all books...');
        const count = books.length;
        const { error } = await supabase.from('books').delete().neq('id', 0); // delete all
        if (error) throw error;
        books = [];
        filteredBooks = [];
        currentPage = 1;
        saveToLocalStorage();
        populateFilterDropdowns();
        renderBooks();
        logActivity('book:delete', `Flushed all ${count} books from catalog`);
        showToast(`Deleted ${count} books`);
    } catch (error) {
        console.error('Error flushing books:', error);
        showToast('Failed to flush books: ' + error.message);
    }
};

// --- Lending Logic ---

window.resetLendingForm = function () {
    const form = document.getElementById('add-lending-form');
    if (form) form.reset();
    lendingSelectedBooks = [];
    renderLendingBooks();
    document.querySelectorAll('.duration-chip').forEach(c => c.classList.remove('active'));
    const lendDateEl = document.getElementById('lend-date');
    if (lendDateEl) {
        lendDateEl.value = new Date().toISOString().split('T')[0];
    }
}

window.updateLendingAutocomplete = function (query) {
    const resultsContainer = document.getElementById('lending-search-results');
    if (!query || !query.trim()) {
        resultsContainer.style.display = 'none';
        return;
    }

    const q = query.toLowerCase().trim();
    const matched = books.filter(b => {
        const idStr = String(b.id || '').toLowerCase();
        const nameStr = (b.name || '').toLowerCase();
        const sinNameStr = (b.sinhalaName || '').toLowerCase();

        const idMatch = idStr.includes(q);
        const nameMatch = nameStr.includes(q) || sinNameStr.includes(q);

        const isAlreadySelected = lendingSelectedBooks.some(s => String(s.id) === String(b.id));
        const isLent = lendings.some(l => 
            l.status === 'lent' && 
            Array.isArray(l.books) && 
            l.books.some(lb => String(lb.id) === String(b.id) && !lb.returned)
        );

        return (idMatch || nameMatch) && !isAlreadySelected && !isLent;
    }).slice(0, 10);

    if (matched.length === 0) {
        resultsContainer.style.display = 'none';
        return;
    }

    resultsContainer.innerHTML = matched.map(b => `
        <li onclick="addLendingBook('${b.id}')">
            <strong>#${b.id}</strong> - ${escapeHTML(b.name)} ${b.sinhalaName ? `<span style="opacity:0.7;">(${escapeHTML(b.sinhalaName)})</span>` : ''}
        </li>
    `).join('');
    resultsContainer.style.display = 'block';
}

window.addLendingBook = function (id) {
    const book = books.find(b => String(b.id) === String(id));
    if (book) {
        lendingSelectedBooks.push(book);
        renderLendingBooks();
        document.getElementById('lending-book-search').value = '';
        document.getElementById('lending-search-results').style.display = 'none';
    }
}

window.removeLendingBook = function (index) {
    lendingSelectedBooks.splice(index, 1);
    renderLendingBooks();
}

function renderLendingBooks() {
    const wrapper = document.getElementById('lending-books-wrapper');
    const input = document.getElementById('lending-book-search');

    // Remove old chips
    wrapper.querySelectorAll('.tag-chip').forEach(c => c.remove());

    // Add new chips
    lendingSelectedBooks.forEach((book, index) => {
        const span = document.createElement('span');
        span.className = 'tag-chip';
        span.title = book.name || '';
        span.innerHTML = `
            #${book.id}
            <button type="button" class="tag-remove" onclick="removeLendingBook(${index})">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>
        `;
        wrapper.insertBefore(span, input);
    });
}

window.filterLendingByBorrower = function (name) {
    const searchInput = document.getElementById('lending-search');
    if (searchInput) {
        searchInput.value = name;
        renderLendingPage();
    }
}

function renderLendingPage() {
    const activeContainer = document.getElementById('active-lendings-table-container');
    const historyContainer = document.getElementById('returned-lendings-table-container');
    const searchInput = document.getElementById('lending-search');
    const query = searchInput ? searchInput.value.toLowerCase().trim() : '';

    let active = lendings.filter(l => l.status === 'lent').sort((a, b) => new Date(b.lendDate || 0) - new Date(a.lendDate || 0));
    let history = lendings.filter(l => l.status === 'returned').sort((a, b) => new Date(b.returnDate || 0) - new Date(a.returnDate || 0));

    if (query) {
        active = active.filter(l => (l.borrower || '').toLowerCase().includes(query));
        history = history.filter(l => (l.borrower || '').toLowerCase().includes(query));
    }

    if (activeContainer) {
        activeContainer.innerHTML = renderLendingTable(active, true);
        activeContainer.querySelectorAll('.lending-borrower-cell').forEach(td => {
            td.addEventListener('click', () => filterLendingByBorrower(td.dataset.borrower));
        });
    }
    if (historyContainer) {
        historyContainer.innerHTML = renderLendingTable(history, false);
        historyContainer.querySelectorAll('.lending-borrower-cell').forEach(td => {
            td.addEventListener('click', () => filterLendingByBorrower(td.dataset.borrower));
        });
    }
}
window.renderLendingPage = renderLendingPage;

function renderLendingTable(data, isActive) {
    if (data.length === 0) return `<p class="empty-state">No records found.</p>`;

    return `
        <table class="lending-table">
            <thead>
                <tr>
                    <th>Borrower</th>
                    <th>Books</th>
                    <th>Date</th>
                    ${isActive ? '<th>Wait Time</th>' : '<th>Returned</th>'}
                    <th>Action</th>
                </tr>
            </thead>
            <tbody>
                ${data.map(l => {
        const lendTime = l.lendDate ? new Date(l.lendDate) : new Date();
        const days = isActive ? Math.max(0, Math.floor((new Date() - lendTime) / (1000 * 60 * 60 * 24))) : 0;
        const dayClass = days > 30 ? 'days-high' : days > 14 ? 'days-med' : 'days-low';

        return `
                    <tr>
                        <td class="lending-borrower-cell" style="font-weight:600; cursor:pointer;" data-borrower="${escapeHTML(l.borrower)}" title="Click to see all history for ${escapeHTML(l.borrower)}">${escapeHTML(l.borrower)}</td>
                        <td>
                            <div class="lending-books-list">
                                ${(Array.isArray(l.books) ? l.books : []).map(b => `
                                    <div class="lending-book-item ${b.returned ? 'returned' : ''}">
                                        <div style="display:flex; align-items:center; gap:0.5rem; justify-content:space-between; width:100%;">
                                            <span><span class="lending-book-id">#${b.id}</span> ${escapeHTML(b.name)}</span>
                                            <div style="display:flex; align-items:center; gap:0.5rem;">
                                                ${(() => {
                if (b.returned && b.returnDate) {
                    return `<span style="font-size:0.7rem; color:var(--text-secondary); white-space:nowrap;">returned ${b.returnDate}</span>`;
                } else if (isActive && !b.returned) {
                    const bookDays = Math.max(0, Math.floor((new Date() - lendTime) / (1000 * 60 * 60 * 24)));
                    const bookDayClass = bookDays > 30 ? 'days-high' : bookDays > 14 ? 'days-med' : 'days-low';
                    return `<span class="days-count ${bookDayClass}" style="font-size:0.7rem; padding:0.15rem 0.4rem;">${bookDays}d</span>`;
                }
                return '';
            })()}
                                                ${(isActive && !b.returned) ? `<button class="btn-icon-tiny" title="Return this book" aria-label="Return this book" onclick="markReturned('${l.id}', '${escapeHTML(b.id)}')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg></button>` : ''}
                                            </div>
                                        </div>
                                    </div>`).join('')}
                            </div>
                        </td>
                        <td style="font-size:0.85rem;">${l.lendDate || ''}</td>
                        <td>
                            ${isActive ? `<span class="days-count ${dayClass}">${days} days</span>` : `<span style="font-size:0.85rem;">${l.returnDate || ''}</span>`}
                        </td>
                        <td>
                            <div style="display:flex; gap:0.5rem;">
                                ${isActive ? `<button class="btn btn-secondary btn-return auth-required" onclick="markReturned('${l.id}')">Return All</button>` : ''}
                                <button class="btn btn-icon auth-required" title="Delete record" onclick="deleteLendingRecord('${l.id}')">
                                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
                                </button>
                            </div>
                        </td>
                    </tr>
                `}).join('')}
            </tbody>
        </table>
    `;
}

function renderLendingSummaryStats() {
    const container = document.getElementById('stat-lending-summary');
    if (!container) return;

    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];

    let totalCirculations = 0;
    let returnedBooksCount = 0;
    let activeBooksCount = 0;
    let overdueBooksCount = 0;

    const borrowerStats = {};
    const bookBorrowCounts = {};

    lendings.forEach(l => {
        const booksInLending = Array.isArray(l.books) ? l.books : [];
        const lendTime = l.lendDate ? new Date(l.lendDate) : today;
        const diffDays = Math.max(0, Math.floor((today - lendTime) / (1000 * 60 * 60 * 24)));
        const isLendingOverdue = l.status === 'lent' && (l.returnDate ? l.returnDate < todayStr : diffDays > 30);

        booksInLending.forEach(b => {
            totalCirculations++;
            if (b.returned) {
                returnedBooksCount++;
            } else {
                activeBooksCount++;
                if (isLendingOverdue) overdueBooksCount++;
            }

            // Track book popularity
            const bTitle = b.name || `Book #${b.id}`;
            bookBorrowCounts[bTitle] = (bookBorrowCounts[bTitle] || 0) + 1;
        });

        // Track borrower stats
        if (l.borrower) {
            if (!borrowerStats[l.borrower]) {
                borrowerStats[l.borrower] = { total: 0, active: 0, lendDate: l.lendDate };
            }
            borrowerStats[l.borrower].total += booksInLending.length;
            borrowerStats[l.borrower].active += booksInLending.filter(b => !b.returned).length;
        }
    });

    const returnRate = totalCirculations > 0 ? Math.round((returnedBooksCount / totalCirculations) * 100) : 100;

    container.innerHTML = `
        <div class="stat-card" style="background:var(--surface); border:1px solid var(--border-color); padding:1.25rem; border-radius:12px; text-align:center;">
            <div style="font-size:0.85rem; color:var(--text-secondary); font-weight:600;">Total Circulations</div>
            <div style="font-size:2rem; font-weight:700; color:var(--accent-primary); margin:0.4rem 0;">${totalCirculations}</div>
            <div style="font-size:0.75rem; color:var(--text-secondary);">All-time book loans</div>
        </div>
        <div class="stat-card" style="background:var(--surface); border:1px solid var(--border-color); padding:1.25rem; border-radius:12px; text-align:center;">
            <div style="font-size:0.85rem; color:var(--text-secondary); font-weight:600;">Currently Out</div>
            <div style="font-size:2rem; font-weight:700; color:#3b82f6; margin:0.4rem 0;">${activeBooksCount}</div>
            <div style="font-size:0.75rem; color:var(--text-secondary);">Active books with patrons</div>
        </div>
        <div class="stat-card" style="background:var(--surface); border:1px solid var(--border-color); padding:1.25rem; border-radius:12px; text-align:center;">
            <div style="font-size:0.85rem; color:var(--text-secondary); font-weight:600;">Overdue Loans</div>
            <div style="font-size:2rem; font-weight:700; color:#ef4444; margin:0.4rem 0;">${overdueBooksCount}</div>
            <div style="font-size:0.75rem; color:var(--text-secondary);">Past expected return date</div>
        </div>
        <div class="stat-card" style="background:var(--surface); border:1px solid var(--border-color); padding:1.25rem; border-radius:12px; text-align:center;">
            <div style="font-size:0.85rem; color:var(--text-secondary); font-weight:600;">Return Rate</div>
            <div style="font-size:2rem; font-weight:700; color:#10b981; margin:0.4rem 0;">${returnRate}%</div>
            <div style="font-size:0.75rem; color:var(--text-secondary);">${returnedBooksCount} books returned safely</div>
        </div>
    `;

    // Render Top Borrowers
    const topBorrowersEl = document.getElementById('stat-lending-top-borrowers');
    if (topBorrowersEl) {
        const sortedBorrowers = Object.entries(borrowerStats)
            .sort((a, b) => b[1].total - a[1].total)
            .slice(0, 10);

        if (sortedBorrowers.length === 0) {
            topBorrowersEl.innerHTML = '<p class="empty-state" style="font-size:0.85rem;">No borrowers recorded yet.</p>';
        } else {
            topBorrowersEl.innerHTML = sortedBorrowers.map(([name, stat], idx) => `
                <div style="display:flex; justify-content:space-between; align-items:center; padding:0.6rem 0; border-bottom:1px solid var(--border-color); font-size:14px;">
                    <div>
                        <span style="font-weight:600;">#${idx + 1} ${escapeHTML(name)}</span>
                        ${stat.active > 0 ? `<span style="font-size:0.75rem; color:#ef4444; margin-left:0.5rem;">(${stat.active} active)</span>` : ''}
                    </div>
                    <span style="font-weight:700; color:var(--accent-primary);">${stat.total} borrowed</span>
                </div>
            `).join('');
        }
    }

    // Render Most Borrowed Books
    const topBooksEl = document.getElementById('stat-lending-top-books');
    if (topBooksEl) {
        const sortedBooks = Object.entries(bookBorrowCounts)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10);

        if (sortedBooks.length === 0) {
            topBooksEl.innerHTML = '<p class="empty-state" style="font-size:0.85rem;">No circulation history yet.</p>';
        } else {
            topBooksEl.innerHTML = sortedBooks.map(([title, count], idx) => `
                <div style="display:flex; justify-content:space-between; align-items:center; padding:0.6rem 0; border-bottom:1px solid var(--border-color); font-size:14px;">
                    <div style="display:flex; align-items:center; gap:0.5rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:80%;">
                        <span style="font-weight:600; color:var(--text-secondary); min-width:24px;">#${idx + 1}</span>
                        <span style="font-weight:600; overflow:hidden; text-overflow:ellipsis;">${escapeHTML(title)}</span>
                    </div>
                    <span style="font-weight:700; color:var(--accent-primary);">${count} ×</span>
                </div>
            `).join('');
        }
    }
}

// --- Lending CSV Export / Import ---

window.exportLendingCsv = function () {
    if (lendings.length === 0) return showToast('No lending records to export.');

    const escapeCsv = (val) => {
        if (!val) return '';
        const str = String(val);
        if (str.includes(',') || str.includes('"') || str.includes('\n')) {
            return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
    };

    const headers = ['LendingID', 'Borrower', 'LendDate', 'Status', 'ReturnDate', 'BookID', 'BookName', 'BookReturned', 'BookReturnDate'];
    const rows = [headers.join(',')];

    lendings.forEach(l => {
        (Array.isArray(l.books) ? l.books : []).forEach(b => {
            rows.push([
                escapeCsv(l.id),
                escapeCsv(l.borrower),
                escapeCsv(l.lendDate),
                escapeCsv(l.status),
                escapeCsv(l.returnDate || ''),
                escapeCsv(b.id),
                escapeCsv(b.name),
                b.returned ? 'true' : 'false',
                escapeCsv(b.returnDate || '')
            ].join(','));
        });
    });

    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const now = new Date();
    const dt = now.toISOString().replace(/T/, '_').replace(/\..+/, '').replace(/:/g, '-');
    a.download = `mimir_lendings_${dt}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${lendings.length} lending records.`);
};

function parseCsvTokens(rowStr) {
    const rowTokens = [];
    let inQuotes = false;
    let currentToken = '';

    for (let j = 0; j < rowStr.length; j++) {
        const char = rowStr[j];
        if (char === '"') {
            inQuotes = !inQuotes;
        } else if (char === ',' && !inQuotes) {
            rowTokens.push(currentToken);
            currentToken = '';
        } else {
            currentToken += char;
        }
    }
    rowTokens.push(currentToken);
    return rowTokens.map(t => t.trim().replace(/^"|"$/g, '').replace(/""/g, '"'));
}

window.handleLendingCsvImport = function (e) {
    const file = e.target.files[0];
    if (!file) return;
    if (!currentUser) return showToast('Login required to import.');

    const reader = new FileReader();
    reader.onload = async (event) => {
        try {
            const text = event.target.result;
            const lines = text.split(/\r?\n/).filter(l => l.trim());
            if (lines.length < 2) return showToast('CSV file is empty or invalid.');

            const headers = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, ''));
            const idxMap = {};
            headers.forEach((h, i) => idxMap[h] = i);

            const required = ['LendingID', 'Borrower', 'LendDate', 'Status', 'BookID', 'BookName'];
            const missing = required.filter(r => !(r in idxMap));
            if (missing.length > 0) {
                return showToast(`Missing columns: ${missing.join(', ')}`);
            }

            const lendingMap = {};
            for (let i = 1; i < lines.length; i++) {
                const clean = parseCsvTokens(lines[i]);
                const lendId = clean[idxMap['LendingID']];
                if (!lendId) continue;

                if (!lendingMap[lendId]) {
                    lendingMap[lendId] = {
                        id: lendId,
                        borrower: clean[idxMap['Borrower']] || '',
                        lendDate: clean[idxMap['LendDate']] || '',
                        status: clean[idxMap['Status']] || 'lent',
                        returnDate: (idxMap['ReturnDate'] !== undefined ? clean[idxMap['ReturnDate']] : '') || '',
                        books: [],
                        created_at: new Date().toISOString()
                    };
                }

                lendingMap[lendId].books.push({
                    id: parseInt(clean[idxMap['BookID']], 10) || 0,
                    name: clean[idxMap['BookName']] || '',
                    returned: ((idxMap['BookReturned'] !== undefined ? clean[idxMap['BookReturned']] : '') || '').toLowerCase() === 'true',
                    returnDate: (idxMap['BookReturnDate'] !== undefined ? clean[idxMap['BookReturnDate']] : '') || ''
                });
            }

            const newRecords = Object.values(lendingMap);
            if (newRecords.length === 0) return showToast('No valid lending records found in CSV.');

            const existingIds = new Set(lendings.map(l => l.id));
            const toImport = newRecords.filter(r => !existingIds.has(r.id));
            const skipped = newRecords.length - toImport.length;

            showToast(`Importing ${toImport.length} lending records...`);

            for (const record of toImport) {
                // Upsert to Supabase with fallback for snake_case
                let { error: insertErr } = await supabase.from('lendings').upsert(record);
                if (insertErr && (insertErr.message?.includes('column') || insertErr.code === '42703')) {
                    const snakeRecord = {
                        id: record.id,
                        borrower: record.borrower,
                        lend_date: record.lendDate,
                        status: record.status,
                        return_date: record.returnDate || null,
                        books: record.books,
                        created_at: record.created_at
                    };
                    const retry = await supabase.from('lendings').upsert(snakeRecord);
                    if (retry.error) throw retry.error;
                } else if (insertErr) {
                    throw insertErr;
                }
                lendings.push(record);
            }

            saveLendingsToLocalStorage();
            renderLendingPage();
            renderStats();
            renderBooks();
            showToast(`Imported ${toImport.length} records${skipped > 0 ? `. ${skipped} duplicates skipped` : ''}`);
        } catch (err) {
            console.error('Lending CSV import error:', err);
            showToast('Failed to import lending CSV: ' + err.message);
        }
    };
    reader.readAsText(file);
    e.target.value = '';
};

// --- New Auth UI & User Management ---

window.toggleLoginModal = function (show) {
    const modal = document.getElementById('login-modal');
    if (modal) modal.style.display = show ? 'flex' : 'none';
}

window.handleLoginSubmit = async function (e) {
    e.preventDefault();
    const user = document.getElementById('login-username').value;
    const pass = document.getElementById('login-password').value;
    const success = await signIn(user, pass);
    if (success) {
        toggleLoginModal(false);
        document.getElementById('login-form').reset();
    }
}

window.toggleUserMgmtModal = async function (show) {
    const modal = document.getElementById('user-mgmt-modal');
    if (modal) modal.style.display = show ? 'flex' : 'none';
    if (show) {
        showUserTab('list');
        await refreshUserList();
    }
}

window.showUserTab = function (tab) {
    const listTab = document.getElementById('user-list-view');
    const createTab = document.getElementById('user-create-view');
    const listBtn = document.getElementById('user-tab-list');
    const createBtn = document.getElementById('user-tab-create');

    if (tab === 'list') {
        listTab.style.display = 'block';
        createTab.style.display = 'none';
        listBtn.classList.add('active');
        createBtn.classList.remove('active');
    } else {
        listTab.style.display = 'none';
        createTab.style.display = 'block';
        listBtn.classList.remove('active');
        createBtn.classList.add('active');
    }
}

async function refreshUserList() {
    const container = document.getElementById('users-table-container');
    container.innerHTML = '<p class="loading">Loading users...</p>';

    try {
        const { data: usersList, error } = await supabase
            .from('users')
            .select('id, username, role')
            .order('username');
        if (error) throw error;

        if (!usersList || usersList.length === 0) {
            container.innerHTML = '<p>No users found.</p>';
            return;
        }

        container.innerHTML = `
            <table class="user-mgmt-table">
                <thead>
                    <tr>
                        <th>Username</th>
                        <th>Role</th>
                        <th>Actions</th>
                    </tr>
                </thead>
                <tbody>
                    ${usersList.map(u => `
                        <tr>
                            <td><strong>${escapeHTML(u.username)}</strong></td>
                            <td><span class="role-badge role-${u.role}">${u.role}</span></td>
                            <td>
                                ${u.username !== 'admin' ? `
                                    <button class="btn btn-secondary" style="font-size:0.75rem; padding:0.25rem 0.5rem;" onclick="promptResetPassword('${u.id}', '${u.username}')">Reset Pass</button>
                                ` : '<span style="color:var(--text-secondary); font-size:0.8rem;">Root</span>'}
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;
    } catch (e) {
        console.error("Failed to fetch users:", e);
        let errorMsg = e.message || JSON.stringify(e);
        if (e.code === '42501') errorMsg = "Permission denied. Ensure your user profile has 'admin' role in the 'users' table.";
        container.innerHTML = `<p class="error">Error loading users: ${errorMsg}</p>`;
    }
}

window.promptResetPassword = async function (uid, username) {
    // With Supabase, password reset requires the user's actual email.
    // Since we use @mimir.local addresses (not real), prompt admin to set new password directly.
    const newPass = prompt(`Enter a new password for "${username}" (min 6 chars):`);
    if (!newPass || newPass.length < 6) return showToast('Password too short or cancelled.');

    try {
        // Admin password reset via Supabase Admin API requires service_role key (not safe in browser).
        // Best practice: use the Supabase dashboard or a server-side function.
        showToast('To reset passwords for other users, use the Supabase Dashboard → Authentication → Users.');
    } catch (e) {
        console.error("Failed to reset password:", e);
        showToast("Error: " + e.message);
    }
}

window.handleCreateUser = async function (e) {
    e.preventDefault();
    if (!currentUser) return showToast("Login required!");
    const user = document.getElementById('new-username').value.trim();
    const pass = document.getElementById('new-password').value;
    const role = document.getElementById('new-role').value;

    if (!user || pass.length < 6) return showToast("Invalid username or short password.");

    try {
        showToast("Creating user...");
        const email = getMimirEmail(user);

        // Sign up the new user (Supabase does not log out current user on signUp)
        const { data: signUpData, error: signUpError } = await supabase.auth.signUp({ email, password: pass });
        if (signUpError) throw signUpError;

        const newUid = signUpData.user?.id;
        if (!newUid) throw new Error('User creation failed — no UID returned.');

        // Insert into users profile table
        const { error: insertError } = await supabase.from('users').insert({
            id: newUid,
            username: user,
            role: role,
            created_at: new Date().toISOString()
        });
        if (insertError) throw insertError;

        showToast("User created successfully!");
        document.getElementById('user-create-view').querySelector('form').reset();
        showUserTab('list');
        await refreshUserList();
    } catch (e) {
        console.error("Failed to create user:", e);
        showToast("Failed to create user: " + e.message);
    }
}

// ==========================================
// Tag Management
// ==========================================
window.toggleTagMgmtModal = function (show) {
    const modal = document.getElementById('tag-mgmt-modal');
    if (modal) modal.style.display = show ? 'flex' : 'none';
}

window.openTagMgmtModal = function () {
    toggleTagMgmtModal(true);
    renderTagList();
}

function renderTagList() {
    const container = document.getElementById('tags-table-container');
    if (!container) return;

    const tagCounts = {};
    books.forEach(b => {
        (b.tags || []).forEach(t => {
            const tag = t.trim();
            if (tag) {
                tagCounts[tag] = (tagCounts[tag] || 0) + 1;
            }
        });
    });

    const sortedTags = Object.entries(tagCounts).sort((a, b) => a[0].localeCompare(b[0]));

    if (sortedTags.length === 0) {
        container.innerHTML = '<p class="empty-state">No tags found.</p>';
        return;
    }

    container.innerHTML = `
        <div style="width: 100%; overflow-x: auto;">
            <table class="user-mgmt-table" style="width: 100%; text-align: left;">
                <thead>
                    <tr>
                        <th>Tag Name</th>
                        <th>Count</th>
                        <th>Actions</th>
                    </tr>
                </thead>
                <tbody>
                    ${sortedTags.map(([tag, count]) => `
                        <tr>
                            <td><span class="book-tag-chip" style="margin:0;">${escapeHTML(tag)}</span></td>
                            <td>${count}</td>
                            <td style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                                <button type="button" class="btn btn-secondary tag-rename-btn" style="font-size:0.75rem; padding:0.4rem 0.6rem;" data-tag="${escapeHTML(tag)}">Rename</button>
                                <button type="button" class="btn btn-danger tag-delete-btn" style="font-size:0.75rem; padding:0.4rem 0.6rem;" data-tag="${escapeHTML(tag)}">Delete</button>
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>
    `;

    container.querySelectorAll('.tag-rename-btn').forEach(btn => {
        btn.addEventListener('click', () => renameTag(btn.dataset.tag));
    });
    container.querySelectorAll('.tag-delete-btn').forEach(btn => {
        btn.addEventListener('click', () => deleteTag(btn.dataset.tag));
    });
}

window.renameTag = async function (oldTag) {
    const newTag = prompt(`Enter new name for tag "${oldTag}":`, oldTag);
    if (!newTag || newTag.trim() === '' || newTag === oldTag) return;

    const finalTag = newTag.trim();
    let updatedBooksCount = 0;

    books.forEach(b => {
        if (b.tags && b.tags.includes(oldTag)) {
            // Replace the old tag with the new one
            b.tags = b.tags.map(t => t === oldTag ? finalTag : t);
            // Remove duplicates just in case the new tag already existed
            b.tags = [...new Set(b.tags)];
            updatedBooksCount++;
        }
    });

    if (updatedBooksCount > 0) {
        showToast(`Renaming tag in ${updatedBooksCount} books...`);
        await saveData();
        logActivity('tag:rename', `Renamed tag "${oldTag}" → "${finalTag}" (${updatedBooksCount} books)`);
        showToast("Tag renamed successfully.");
        renderTagList();
        applyFilters(); // Re-render books in UI
        populateFilterDropdowns(); // Update tag suggestions if any
    }
}

window.deleteTag = async function (tag) {
    if (!confirm(`Are you sure you want to delete the tag "${tag}" from all books?`)) return;

    let updatedBooksCount = 0;

    books.forEach(b => {
        if (b.tags && b.tags.includes(tag)) {
            b.tags = b.tags.filter(t => t !== tag);
            updatedBooksCount++;
        }
    });

    if (updatedBooksCount > 0) {
        showToast(`Deleting tag from ${updatedBooksCount} books...`);
        await saveData();
        logActivity('tag:delete', `Deleted tag "${tag}" from ${updatedBooksCount} books`);
        showToast("Tag deleted successfully.");
        renderTagList();
        applyFilters();
        populateFilterDropdowns();
    }
}

// ==========================================
// Category Management
// ==========================================
window.toggleCategoryMgmtModal = function (show) {
    const modal = document.getElementById('category-mgmt-modal');
    if (modal) modal.style.display = show ? 'flex' : 'none';
};

window.openCategoryMgmtModal = function () {
    toggleCategoryMgmtModal(true);
    renderCategoryList();
};

function renderCategoryList() {
    const container = document.getElementById('categories-table-container');
    if (!container) return;

    const catCounts = {};
    books.forEach(b => {
        const cat = (b.category || '').trim();
        if (cat) catCounts[cat] = (catCounts[cat] || 0) + 1;
    });

    const sortedCats = Object.entries(catCounts).sort((a, b) => a[0].localeCompare(b[0]));

    if (sortedCats.length === 0) {
        container.innerHTML = '<p class="empty-state">No categories found.</p>';
        return;
    }

    container.innerHTML = `
        <div style="margin-bottom:1rem;">
            <div style="display:flex; gap:0.5rem;">
                <input type="text" id="new-category-input" placeholder="New category name..." style="flex:1; padding:0.5rem 0.75rem; border:1px solid var(--border-color); border-radius:var(--radius-md); background:var(--surface-color); color:var(--text-primary);">
                <button class="btn btn-primary" onclick="addNewCategory()" style="font-size:0.85rem;">Add</button>
            </div>
        </div>
        <div style="width: 100%; overflow-x: auto;">
            <table class="user-mgmt-table" style="width: 100%; text-align: left;">
                <thead>
                    <tr>
                        <th>Category Name</th>
                        <th>Books</th>
                        <th>Actions</th>
                    </tr>
                </thead>
                <tbody>
                    ${sortedCats.map(([cat, count]) => `
                        <tr>
                            <td><strong>${escapeHTML(cat)}</strong></td>
                            <td>${count}</td>
                            <td style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                                <button type="button" class="btn btn-secondary cat-rename-btn" style="font-size:0.75rem; padding:0.4rem 0.6rem;" data-cat="${escapeHTML(cat)}">Rename</button>
                                <button type="button" class="btn btn-danger cat-delete-btn" style="font-size:0.75rem; padding:0.4rem 0.6rem;" data-cat="${escapeHTML(cat)}">Delete</button>
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>
    `;

    container.querySelectorAll('.cat-rename-btn').forEach(btn => {
        btn.addEventListener('click', () => renameCategory(btn.dataset.cat));
    });
    container.querySelectorAll('.cat-delete-btn').forEach(btn => {
        btn.addEventListener('click', () => deleteCategory(btn.dataset.cat));
    });
}

window.addNewCategory = function () {
    const input = document.getElementById('new-category-input');
    const name = (input.value || '').trim();
    if (!name) return showToast('Category name cannot be empty.');

    // Check if already exists
    const exists = books.some(b => (b.category || '').toLowerCase() === name.toLowerCase());
    if (exists) return showToast('Category already exists in the library.');

    // Add to the select dropdown in the form
    const select = document.getElementById('book-category');
    if (select) {
        const option = document.createElement('option');
        option.value = name;
        option.textContent = name;
        select.appendChild(option);
    }

    input.value = '';
    showToast(`Category "${name}" added to the dropdown.`);
    renderCategoryList();
};

window.renameCategory = async function (oldCat) {
    const newCat = prompt(`Enter new name for category "${oldCat}":`, oldCat);
    if (!newCat || newCat.trim() === '' || newCat === oldCat) return;

    const finalCat = newCat.trim();
    let updated = 0;

    books.forEach(b => {
        if ((b.category || '') === oldCat) {
            b.category = finalCat;
            updated++;
        }
    });

    if (updated > 0) {
        showToast(`Renaming category in ${updated} books...`);
        await saveData();
        logActivity('category:rename', `Renamed category "${oldCat}" → "${finalCat}" (${updated} books)`);
        showToast('Category renamed successfully.');
        renderCategoryList();
        populateFilterDropdowns();
        applyFilters();
    }
};

window.deleteCategory = async function (cat) {
    const replacement = prompt(`Delete category "${cat}"?\n\nEnter a replacement category for the ${books.filter(b => b.category === cat).length} affected books (or leave blank to set to "Uncategorized"):`);
    if (replacement === null) return; // cancelled

    const newCat = replacement.trim() || 'Uncategorized';
    let updated = 0;

    books.forEach(b => {
        if ((b.category || '') === cat) {
            b.category = newCat;
            updated++;
        }
    });

    if (updated > 0) {
        await saveData();
        logActivity('category:delete', `Deleted category "${cat}" → moved ${updated} books to "${newCat}"`);
        showToast(`Moved ${updated} books from "${cat}" to "${newCat}".`);
        renderCategoryList();
        populateFilterDropdowns();
        applyFilters();
    }
};

// ==========================================
// Compact View
// ==========================================
window.setViewMode = function (mode) {
    const grid = document.getElementById('books-grid');
    grid.classList.remove('books-grid', 'books-list', 'books-compact');

    document.querySelectorAll('.view-toggle-btn').forEach(b => b.classList.remove('active'));

    if (mode === 'grid') {
        grid.classList.add('books-grid');
    } else if (mode === 'list') {
        grid.classList.add('books-list');
    } else if (mode === 'compact') {
        grid.classList.add('books-compact');
    }

    const activeBtn = document.getElementById(`btn-${mode}-view`);
    if (activeBtn) activeBtn.classList.add('active');

    localStorage.setItem('mimir_view', mode);
};

// ==========================================
// Default Theme Selection
// ==========================================
window.setDefaultTheme = function (themeId) {
    currentSettings.defaultTheme = themeId;
    saveSettings();
    window.setTheme(themeId); // Instantly preview the default theme
    showToast(`Default theme set to "${THEMES.find(t => t.id === themeId)?.name || themeId}".`);
};

window.resetToDefaultTheme = function () {
    const systemDefault = 'light';
    currentSettings.defaultTheme = systemDefault;
    currentSettings.theme = systemDefault;
    currentSettings.font = 'Inter';
    saveSettings();
    window.setTheme(systemDefault);
    window.setFont('Inter');
    showToast('Theme reset to system default.');
};

// ==========================================
// Activity Log
// ==========================================
window.logActivity = function (action, details) {
    let logs = [];
    try {
        logs = JSON.parse(localStorage.getItem('mimir_activity_logs') || '[]');
    } catch (e) { }

    logs.unshift({
        timestamp: new Date().toISOString(),
        action,
        details
    });

    if (logs.length > 500) logs = logs.slice(0, 500); // Keep last 500
    localStorage.setItem('mimir_activity_logs', JSON.stringify(logs));
};

window.toggleActivityLogModal = function (show) {
    const modal = document.getElementById('activity-log-modal');
    if (modal) modal.style.display = show ? 'flex' : 'none';
};

window.openActivityLogModal = function () {
    const searchInput = document.getElementById('activity-log-search');
    const filterSelect = document.getElementById('activity-log-filter');
    if (searchInput && !searchInput.dataset.bound) {
        searchInput.addEventListener('input', () => window.renderActivityLogs());
        searchInput.dataset.bound = 'true';
    }
    if (filterSelect && !filterSelect.dataset.bound) {
        filterSelect.addEventListener('change', () => window.renderActivityLogs());
        filterSelect.dataset.bound = 'true';
    }
    window.toggleActivityLogModal(true);
    window.renderActivityLogs();
};

window.renderActivityLogs = function () {
    const container = document.getElementById('activity-logs-container');
    if (!container) return;

    let logs = [];
    try {
        logs = JSON.parse(localStorage.getItem('mimir_activity_logs') || '[]');
    } catch (e) {
        logs = [];
    }

    const searchInput = document.getElementById('activity-log-search');
    const filterSelect = document.getElementById('activity-log-filter');
    const searchVal = searchInput ? searchInput.value.toLowerCase().trim() : '';
    const filterVal = filterSelect ? filterSelect.value.toLowerCase().trim() : '';

    const filteredLogs = logs.filter(log => {
        const action = (log.action || '').toLowerCase();
        const details = (log.details || '').toLowerCase();

        if (filterVal && !action.includes(filterVal)) return false;
        if (searchVal && !action.includes(searchVal) && !details.includes(searchVal)) return false;
        return true;
    });

    if (filteredLogs.length === 0) {
        container.innerHTML = '<div style="padding:2.5rem; text-align:center; color:var(--text-secondary); font-size:0.9rem;">No activity logs found.</div>';
        return;
    }

    container.innerHTML = `
        <table class="activity-log-table">
            <thead>
                <tr>
                    <th style="width:140px;">Timestamp</th>
                    <th style="width:120px;">Action</th>
                    <th>Details</th>
                </tr>
            </thead>
            <tbody>
                ${filteredLogs.map(log => {
                    const d = new Date(log.timestamp);
                    const formattedDate = isNaN(d) ? log.timestamp : d.toLocaleString();

                    let badgeClass = 'badge-default';
                    const act = (log.action || '').toLowerCase();
                    if (act.includes('book')) badgeClass = 'badge-book';
                    else if (act.includes('lend') || act.includes('return')) badgeClass = 'badge-lend';
                    else if (act.includes('tag')) badgeClass = 'badge-tag';
                    else if (act.includes('category')) badgeClass = 'badge-category';
                    else if (act.includes('user') || act.includes('login') || act.includes('auth')) badgeClass = 'badge-user';

                    return `
                        <tr>
                            <td style="color:var(--text-secondary); font-size:0.75rem; white-space:nowrap;">${formattedDate}</td>
                            <td><span class="activity-log-badge ${badgeClass}">${escapeHTML(log.action)}</span></td>
                            <td style="word-break:break-word;">${escapeHTML(log.details)}</td>
                        </tr>
                    `;
                }).join('')}
            </tbody>
        </table>
    `;
};

window.exportActivityLogs = function () {
    let logs = [];
    try {
        logs = JSON.parse(localStorage.getItem('mimir_activity_logs') || '[]');
    } catch (e) {
        logs = [];
    }

    if (logs.length === 0) return showToast('No logs to export.');

    const headers = ['Timestamp', 'Action', 'Details'];
    const csvRows = [headers.join(',')];

    logs.forEach(l => {
        const row = [
            `"${(l.timestamp || '').replace(/"/g, '""')}"`,
            `"${(l.action || '').replace(/"/g, '""')}"`,
            `"${(l.details || '').replace(/"/g, '""')}"`
        ];
        csvRows.push(row.join(','));
    });

    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mimir_activity_logs_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Activity logs exported to CSV.');
};

window.clearActivityLogs = function () {
    if (!confirm('Are you sure you want to clear all activity logs?')) return;
    localStorage.removeItem('mimir_activity_logs');
    window.renderActivityLogs();
    showToast('Activity logs cleared.');
};

// ==========================================
// Print Catalog
// ==========================================
window.printCatalog = function () {
    // We will use native print. CSS media print queries will format it.
    showToast("Opening print dialog...");
    window.print();
};




// ==========================================
// Home Library Enhancements (v2.4)
// ==========================================

function autoFillPersonSinhala(field, englishName) {
    const clean = (englishName || '').trim().toLowerCase();
    if (!clean) return;
    const sinInputId = field === 'author' ? 'book-author-sinhala' : 'book-translator-sinhala';
    const sinKey = field === 'author' ? 'authorSinhala' : 'translatorSinhala';
    const sinInput = document.getElementById(sinInputId);
    if (!sinInput || sinInput.value.trim()) return;

    const match = books.find(b => (b[field] || '').trim().toLowerCase() === clean && (b[sinKey] || '').trim());
    if (match) {
        sinInput.value = match[sinKey].trim();
    }
}

function copyBookDetails(id) {
    const book = books.find(b => b.id === id);
    if (!book) return;
    const titlePart = book.sinhalaName ? `${book.name} (${book.sinhalaName})` : book.name;
    const authorPart = book.authorSinhala ? `${book.author} (${book.authorSinhala})` : book.author;
    const text = `${titlePart} — ${authorPart} [#${String(book.id).padStart(4, '0')}]`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => showToast('Copied book details'));
    } else {
        showToast(text);
    }
}

// Random Book Picker
window.toggleRandomBookModal = function (show) {
    const modal = document.getElementById('random-book-modal');
    if (modal) modal.style.display = show ? 'flex' : 'none';
};

window.pickRandomBook = function () {
    const pool = filteredBooks.length > 0 ? filteredBooks : books;
    if (pool.length === 0) return showToast('No books available to pick');

    const book = pool[Math.floor(Math.random() * pool.length)];
    const isLent = lendings.some(l => l.status === 'lent' && Array.isArray(l.books) && l.books.some(lb => String(lb.id) === String(book.id) && !lb.returned));
    const body = document.getElementById('random-book-body');
    if (body) {
        body.innerHTML = `
            <div style="padding:1rem; border:1px solid var(--border-color); border-radius:var(--radius-md); background:var(--bg-color);">
                <div style="font-size:0.8rem; color:var(--text-secondary); font-variant-numeric:tabular-nums;">#${String(book.id).padStart(4, '0')} · ${escapeHTML(book.category)} · ${isLent ? 'Currently Lent Out' : 'Available'}</div>
                <div style="font-family:var(--font-heading); font-size:1.3rem; font-weight:600; margin-top:0.4rem;">${escapeHTML(book.name)}</div>
                ${book.sinhalaName ? `<div lang="si" style="font-size:1.05rem; color:var(--text-secondary); margin-top:0.25rem;">${escapeHTML(book.sinhalaName)}</div>` : ''}
                <div style="font-size:0.9rem; margin-top:0.75rem; color:var(--text-primary);">By ${escapeHTML(book.author)}${book.authorSinhala ? ` (${escapeHTML(book.authorSinhala)})` : ''}</div>
            </div>
        `;
    }
    window.toggleRandomBookModal(true);
};

// Lending Duration Preset Chips
window.setLendingDuration = function (days, btnEl) {
    const lendDateEl = document.getElementById('lend-date');
    const dueDateEl = document.getElementById('lend-due-date');
    if (!dueDateEl) return;

    const baseDate = lendDateEl && lendDateEl.value ? new Date(lendDateEl.value) : new Date();
    baseDate.setDate(baseDate.getDate() + days);
    dueDateEl.value = baseDate.toISOString().split('T')[0];

    document.querySelectorAll('.duration-chip').forEach(c => c.classList.remove('active'));
    if (btnEl) btnEl.classList.add('active');
};

// Wishlist ("Books to Buy")
function loadWishlist() {
    try {
        wishlist = JSON.parse(localStorage.getItem('mimir_wishlist') || '[]');
    } catch (e) {
        wishlist = [];
    }
}

function saveWishlist() {
    localStorage.setItem('mimir_wishlist', JSON.stringify(wishlist));
}

function renderWishlist() {
    loadWishlist();
    const container = document.getElementById('wishlist-container');
    if (!container) return;

    if (wishlist.length === 0) {
        container.innerHTML = '<p class="empty-state">Your wishlist is empty. Add books you plan to buy or borrow.</p>';
        return;
    }

    container.innerHTML = wishlist.map(item => `
        <div class="wishlist-item">
            <div>
                <div style="font-weight:600; font-size:1rem;">${escapeHTML(item.title)}</div>
                <div class="wishlist-meta">
                    ${item.author ? `By ${escapeHTML(item.author)}` : 'Unknown author'}
                    ${item.price ? ` · Est. ${escapeHTML(item.price)}` : ''}
                    ${item.notes ? ` · ${escapeHTML(item.notes)}` : ''}
                </div>
            </div>
            <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                ${currentUser ? `<button type="button" class="btn btn-primary" style="font-size:0.8rem; padding:0.4rem 0.75rem;" onclick="moveWishlistToLibrary('${item.id}')">Move to Library</button>` : ''}
                <button type="button" class="btn btn-secondary" style="font-size:0.8rem; padding:0.4rem 0.75rem;" onclick="removeWishlistItem('${item.id}')">Remove</button>
            </div>
        </div>
    `).join('');
}

window.handleAddWishlist = function (e) {
    e.preventDefault();
    loadWishlist();
    const title = (document.getElementById('wish-title')?.value || '').trim();
    const author = (document.getElementById('wish-author')?.value || '').trim();
    const price = (document.getElementById('wish-price')?.value || '').trim();
    const notes = (document.getElementById('wish-notes')?.value || '').trim();
    if (!title) return;

    wishlist.unshift({
        id: String(Date.now()),
        title,
        author,
        price,
        notes,
        addedAt: new Date().toISOString()
    });
    saveWishlist();
    document.getElementById('add-wishlist-form')?.reset();
    renderWishlist();
    showToast(`Added "${title}" to wishlist`);
};

window.removeWishlistItem = function (id) {
    loadWishlist();
    wishlist = wishlist.filter(w => w.id !== id);
    saveWishlist();
    renderWishlist();
    showToast('Removed from wishlist');
};

window.moveWishlistToLibrary = function (id) {
    loadWishlist();
    const item = wishlist.find(w => w.id === id);
    if (!item) return;

    const addTab = document.querySelector('.tab-btn[data-target="add-book"]');
    if (addTab) addTab.click();

    const nameEl = document.getElementById('book-name');
    const sinEl = document.getElementById('book-sinhala-name');
    const authorEl = document.getElementById('book-author');
    const isSin = /[\u0D80-\u0DFF]/.test(item.title);
    if (isSin && sinEl) sinEl.value = item.title;
    else if (nameEl) nameEl.value = item.title;
    if (authorEl && item.author) authorEl.value = item.author;

    wishlist = wishlist.filter(w => w.id !== id);
    saveWishlist();
    showToast('Pre-filled book details from wishlist');
};

// Full JSON Backup & Restore
window.exportFullBackup = function () {
    loadWishlist();
    const payload = {
        version: 1,
        exportedAt: new Date().toISOString(),
        books,
        lendings,
        wishlist,
        settings: currentSettings
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mimir_backup_${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Full JSON backup downloaded');
};

window.restoreFullBackup = function (e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
        try {
            const data = JSON.parse(ev.target.result);
            if (!Array.isArray(data.books)) throw new Error('Invalid backup format');
            if (!confirm(`Restore ${data.books.length} books and ${(data.lendings || []).length} lending records from backup?\n\nThis will overwrite local data.`)) {
                return;
            }
            books = data.books;
            if (Array.isArray(data.lendings)) {
                lendings = data.lendings;
                saveLendingsToLocalStorage();
            }
            if (Array.isArray(data.wishlist)) {
                wishlist = data.wishlist;
                saveWishlist();
            }
            if (data.settings && typeof data.settings === 'object') {
                currentSettings = { ...currentSettings, ...data.settings };
                saveSettings();
                applySettings();
            }
            await saveData();
            populateFilterDropdowns();
            renderBooks();
            showToast('Backup restored');
        } catch (err) {
            console.error('Backup restore failed:', err);
            showToast('Failed to restore backup: ' + err.message);
        } finally {
            e.target.value = '';
        }
    };
    reader.readAsText(file);
};

// Duplicate Book Checker
window.toggleDuplicatesModal = function (show) {
    const modal = document.getElementById('duplicates-modal');
    if (modal) modal.style.display = show ? 'flex' : 'none';
};

window.openDuplicatesModal = function () {
    const container = document.getElementById('duplicates-container');
    if (!container) return;

    const groups = {};
    books.forEach(b => {
        const keyEng = (b.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const keySin = b.sinhalaName ? normalizeSinhala(b.sinhalaName).replace(/\s+/g, '') : '';
        const key = keyEng || keySin;
        if (!key) return;
        if (!groups[key]) groups[key] = [];
        groups[key].push(b);
    });

    const dupGroups = Object.values(groups).filter(g => g.length > 1);
    if (dupGroups.length === 0) {
        container.innerHTML = '<p class="empty-state">No duplicate titles detected in your collection.</p>';
    } else {
        container.innerHTML = dupGroups.map(group => `
            <div style="border:1px solid var(--border-color); border-radius:var(--radius-md); padding:0.85rem; margin-bottom:0.75rem; background:var(--bg-color);">
                <div style="font-weight:600; margin-bottom:0.5rem;">${escapeHTML(group[0].name)} (${group.length} copies)</div>
                ${group.map(b => `
                    <div style="display:flex; justify-content:space-between; align-items:center; padding:0.35rem 0; border-top:1px solid var(--border-color); font-size:0.85rem;">
                        <span>#${String(b.id).padStart(4, '0')} · ${escapeHTML(b.author)} · ${escapeHTML(b.category)}</span>
                        ${currentUser ? `<button type="button" class="btn btn-secondary" style="padding:0.25rem 0.6rem; font-size:0.75rem;" onclick="toggleDuplicatesModal(false); startEditMode(${b.id});">Edit</button>` : ''}
                    </div>
                `).join('')}
            </div>
        `).join('');
    }
    window.toggleDuplicatesModal(true);
};

// Annual Library Summary ("Year in Review")
window.renderYearInReview = function (selectedYear = null) {
    const yearSelect = document.getElementById('stats-year-select');
    const container = document.getElementById('stat-year-review');
    if (!container) return;

    const currentYear = String(new Date().getFullYear());
    const yearsSet = new Set([currentYear]);
    lendings.forEach(l => {
        const d = l.lendDate || l.created_at;
        if (d && /^\d{4}/.test(d)) yearsSet.add(d.slice(0, 4));
    });
    const years = [...yearsSet].sort((a, b) => b.localeCompare(a));

    const activeYear = selectedYear || (yearSelect && yearSelect.value) || currentYear;
    if (yearSelect) {
        yearSelect.innerHTML = years.map(y => `<option value="${y}" ${y === activeYear ? 'selected' : ''}>${y}</option>`).join('');
    }

    const yearLendings = lendings.filter(l => (l.lendDate || l.created_at || '').startsWith(activeYear));
    let booksLentCount = 0;
    const bookCounts = {};
    const borrowerCounts = {};

    yearLendings.forEach(l => {
        const items = Array.isArray(l.books) ? l.books : [];
        booksLentCount += items.length;
        if (l.borrower) borrowerCounts[l.borrower] = (borrowerCounts[l.borrower] || 0) + items.length;
        items.forEach(b => {
            const label = b.name || `#${b.id}`;
            bookCounts[label] = (bookCounts[label] || 0) + 1;
        });
    });

    const topBook = Object.entries(bookCounts).sort((a, b) => b[1] - a[1])[0];
    const topBorrower = Object.entries(borrowerCounts).sort((a, b) => b[1] - a[1])[0];

    container.innerHTML = `
        <div class="stat-card" style="background:var(--surface); border:1px solid var(--border-color); padding:1rem; border-radius:10px; text-align:center;">
            <div style="font-size:0.8rem; color:var(--text-secondary);">Books in Catalog</div>
            <div style="font-size:1.75rem; font-weight:600; color:var(--accent-primary); margin-top:0.25rem;">${books.length}</div>
        </div>
        <div class="stat-card" style="background:var(--surface); border:1px solid var(--border-color); padding:1rem; border-radius:10px; text-align:center;">
            <div style="font-size:0.8rem; color:var(--text-secondary);">Books Lent in ${escapeHTML(activeYear)}</div>
            <div style="font-size:1.75rem; font-weight:600; color:var(--accent-primary); margin-top:0.25rem;">${booksLentCount}</div>
        </div>
        <div class="stat-card" style="background:var(--surface); border:1px solid var(--border-color); padding:1rem; border-radius:10px; text-align:center;">
            <div style="font-size:0.8rem; color:var(--text-secondary);">Most Borrowed Book</div>
            <div style="font-size:0.95rem; font-weight:600; margin-top:0.5rem;">${topBook ? `${escapeHTML(topBook[0])} (${topBook[1]})` : 'No loans'}</div>
        </div>
        <div class="stat-card" style="background:var(--surface); border:1px solid var(--border-color); padding:1rem; border-radius:10px; text-align:center;">
            <div style="font-size:0.8rem; color:var(--text-secondary);">Top Borrower</div>
            <div style="font-size:0.95rem; font-weight:600; margin-top:0.5rem;">${topBorrower ? `${escapeHTML(topBorrower[0])} (${topBorrower[1]})` : 'No loans'}</div>
        </div>
    `;
};

// PWA Service Worker Registration
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch(() => { /* ignore in non-HTTPS local dev */ });
    });
}
