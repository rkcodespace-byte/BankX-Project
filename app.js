
const API = "/api";

let analyticsChart = null;
let transactionRecords = [];

const money = value =>
    "₹" + Number(value || 0).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

function toast(message) {
    const element = document.getElementById("toast");

    if (!element) {
        console.log(message);
        return;
    }

    element.textContent = message;
    element.classList.add("show");

    setTimeout(() => {
        element.classList.remove("show");
    }, 3500);
}

async function request(url, options = {}) {
    const response = await fetch(API + url, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            ...(options.headers || {})
        }
    });

    let data = {};

    try {
        data = await response.json();
    } catch {
        data = {};
    }

    if (!response.ok) {
        const detail = data.detail;

        throw new Error(
            typeof detail === "string"
                ? detail
                : JSON.stringify(detail || "Request failed")
        );
    }

    return data;
}

function getArray(data, key) {
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.[key])) return data[key];
    return [];
}

function getDate(value) {
    if (!value) return "-";
    return String(value).replace("T", " ").slice(0, 19);
}

function getDateOnly(value) {
    if (!value) return "";
    return String(value).slice(0, 10);
}

function setText(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
}

function getTransactionType(transaction) {
    return String(
        transaction.transaction_type ||
        transaction.type ||
        ""
    ).toLowerCase();
}

function getTransactionDate(transaction) {
    return (
        transaction.created_at ||
        transaction.date ||
        transaction.timestamp ||
        ""
    );
}

function getAmountHTML(transaction) {
    const amount = Number(transaction.amount || 0);
    const type = getTransactionType(transaction);

    if (type.includes("deposit") || type.includes("credit") || type.includes("received")) {
        return `<span class="amount-positive">+${money(Math.abs(amount))}</span>`;
    }

    if (type.includes("withdraw") || type.includes("debit") || type.includes("sent")) {
        return `<span class="amount-negative">−${money(Math.abs(amount))}</span>`;
    }

    return `<span>${money(amount)}</span>`;
}

// --------------------------------------------------
// NAVIGATION
// --------------------------------------------------

const pageDetails = {
    dashboard: {
        title: "Dashboard",
        subtitle: "Your banking activity and financial overview."
    },
    customers: {
        title: "Customers",
        subtitle: "Register and manage BankX customers."
    },
    accounts: {
        title: "Accounts",
        subtitle: "Manage customer accounts and account balances."
    },
    transactions: {
        title: "Transactions",
        subtitle: "Manage deposits, withdrawals and transaction history."
    },
    transfer: {
        title: "Fund Transfer",
        subtitle: "Transfer money securely between BankX accounts."
    },
    fraud: {
        title: "Fraud Detection",
        subtitle: "Review suspicious transactions and monitoring alerts."
    },
    analytics: {
        title: "Analytics",
        subtitle: "Explore transaction patterns and financial performance."
    },
    reports: {
        title: "Reports",
        subtitle: "Generate account statements and financial summaries."
    }
};

function showPage(page) {
    document.querySelectorAll(".page").forEach(item => {
        item.classList.remove("active-page");
    });

    document.querySelectorAll(".nav-link").forEach(item => {
        item.classList.remove("active");
    });

    const pageElement = document.getElementById(page + "-page");

    if (!pageElement) return;

    pageElement.classList.add("active-page");

    const nav = document.querySelector(`[data-page="${page}"]`);

    if (nav) nav.classList.add("active");

    const details = pageDetails[page] || {
        title: "BankX",
        subtitle: "BankX Financial System."
    };

    setText("page-title", details.title);
    setText("breadcrumb-page", details.title);
    setText("page-subtitle", details.subtitle);

    if (page === "dashboard") loadDashboard();
    if (page === "customers") loadCustomers();
    if (page === "accounts") loadAccounts();
    if (page === "transactions") loadTransactions();
    if (page === "fraud") loadFraud();
    if (page === "analytics") loadAnalytics();
    if (page === "reports") loadSummary();
}

document.querySelectorAll(".nav-link").forEach(link => {
    link.addEventListener("click", event => {
        event.preventDefault();
        showPage(link.dataset.page);
    });
});

function refreshCurrentPage() {
    const activePage = document.querySelector(".page.active-page");

    if (!activePage) {
        loadDashboard();
        return;
    }

    const page = activePage.id.replace("-page", "");

    if (page === "dashboard") loadDashboard();
    if (page === "customers") loadCustomers();
    if (page === "accounts") loadAccounts();
    if (page === "transactions") loadTransactions();

    if (page === "transfer") {
        loadTransactions();
        loadAccounts();
    }

    if (page === "fraud") loadFraud();
    if (page === "analytics") loadAnalytics();
    if (page === "reports") loadSummary();
}

// --------------------------------------------------
// DASHBOARD
// --------------------------------------------------

async function loadDashboard() {
    try {
        const data = await request("/dashboard");

        const totalCustomers =
            data.total_customers ?? data.customers ?? 0;

        const totalAccounts =
            data.total_accounts ?? data.accounts ?? 0;

        const totalTransactions =
            data.total_transactions ?? data.transactions ?? 0;

        setText("total-customers", totalCustomers);
        setText("total-accounts", totalAccounts);
        setText("total-transactions", totalTransactions);
        setText("suspicious-transactions", data.suspicious_transactions ?? 0);

        setText("total-deposits", money(data.total_deposits));
        setText("total-balance", money(data.total_balance));

        let transactions = getArray(data, "recent_transactions");

        // Dashboard API may not return recent_transactions.
        // Use the transactions endpoint as a fallback.
        if (!transactions.length) {
            try {
                const transactionData = await request("/transactions");
                transactions = getArray(transactionData, "transactions");
            } catch (error) {
                console.warn("Could not load recent transactions:", error);
            }
        }

        const table = document.getElementById("recent-transactions");

        if (table) {
            const recent = transactions.slice(0, 5);

            table.innerHTML = recent.length
                ? recent.map(t => `
                    <tr>
                        <td>${escapeHTML(getDate(getTransactionDate(t)))}</td>
                        <td>${escapeHTML(t.reference || "-")}</td>
                        <td>${escapeHTML(t.account_number || t.account_id || "-")}</td>
                        <td>${escapeHTML(t.transaction_type || t.type || "-")}</td>
                        <td class="amount-cell">${getAmountHTML(t)}</td>
                    </tr>
                `).join("")
                : '<tr><td colspan="5" class="empty">No transactions found</td></tr>';
        }

    } catch (error) {
        console.error("Dashboard error:", error);
        toast("Dashboard: " + error.message);
    }
}

// --------------------------------------------------
// CUSTOMERS
// --------------------------------------------------

async function loadCustomers() {
    try {
        const data = await request("/customers");
        const customers = getArray(data, "customers");

        const table = document.getElementById("customers-table");

        if (!table) return;

        table.innerHTML = customers.length
            ? customers.map(c => `
                <tr>
                    <td>${escapeHTML(c.id)}</td>
                    <td>${escapeHTML(c.name)}</td>
                    <td>${escapeHTML(c.email)}</td>
                    <td>${escapeHTML(c.phone)}</td>
                    <td>${escapeHTML(c.address)}</td>
                </tr>
            `).join("")
            : '<tr><td colspan="5" class="empty">No customers registered</td></tr>';

    } catch (error) {
        toast("Customers: " + error.message);
    }
}

// --------------------------------------------------
// ACCOUNTS
// --------------------------------------------------

async function loadAccounts() {
    try {
        const data = await request("/accounts");
        const accounts = getArray(data, "accounts");

        const table = document.getElementById("accounts-table");

        if (!table) return;

        table.innerHTML = accounts.length
            ? accounts.map(a => `
                <tr>
                    <td>${escapeHTML(a.account_number || "-")}</td>
                    <td>${escapeHTML(a.customer_name || a.customer?.name || "Unknown")}</td>
                    <td>${escapeHTML(a.customer_id ?? "-")}</td>
                    <td>${escapeHTML(a.account_type || "-")}</td>
                    <td class="amount-cell">${money(a.balance)}</td>
                    <td>
                        <span class="live-status">
                            ${escapeHTML(a.status || "Active")}
                        </span>
                    </td>
                </tr>
            `).join("")
            : '<tr><td colspan="6" class="empty">No accounts created</td></tr>';

    } catch (error) {
        toast("Accounts: " + error.message);
    }
}

// --------------------------------------------------
// TRANSACTION HISTORY AND FILTERS
// --------------------------------------------------

async function loadTransactions() {
    try {
        const data = await request("/transactions");
        transactionRecords = getArray(data, "transactions");

        renderTransactions();

    } catch (error) {
        toast("Transactions: " + error.message);
    }
}

function getFilteredTransactions() {
    const search =
        document.getElementById("transaction-search")?.value
            .trim()
            .toLowerCase() || "";

    const fromDate =
        document.getElementById("transaction-from")?.value || "";

    const toDate =
        document.getElementById("transaction-to")?.value || "";

    const selectedType =
        document.getElementById("transaction-type-filter")?.value || "";

    return transactionRecords.filter(t => {
        const searchableText = [
            t.reference,
            t.account_number,
            t.account_id,
            t.related_account,
            t.transaction_type,
            t.type,
            t.description
        ].join(" ").toLowerCase();

        const transactionDate = getDateOnly(getTransactionDate(t));
        const transactionType = getTransactionType(t);

        const matchesSearch =
            !search || searchableText.includes(search);

        const matchesFrom =
            !fromDate || (transactionDate && transactionDate >= fromDate);

        const matchesTo =
            !toDate || (transactionDate && transactionDate <= toDate);

        const matchesType =
            !selectedType || transactionType.includes(selectedType);

        return matchesSearch && matchesFrom && matchesTo && matchesType;
    });
}

function renderTransactions() {
    const table = document.getElementById("transactions-table");

    if (!table) return;

    const filtered = getFilteredTransactions();

    setText(
        "transaction-count",
        `${filtered.length} of ${transactionRecords.length} transaction records`
    );

    table.innerHTML = filtered.length
        ? filtered.map(t => `
            <tr>
                <td>${escapeHTML(getDate(getTransactionDate(t)))}</td>
                <td>${escapeHTML(t.reference || "-")}</td>
                <td>${escapeHTML(t.account_number || t.account_id || "-")}</td>
                <td>${escapeHTML(t.related_account || "-")}</td>
                <td>${escapeHTML(t.transaction_type || t.type || "-")}</td>
                <td>${escapeHTML(t.description || "-")}</td>
                <td class="amount-cell">${getAmountHTML(t)}</td>
            </tr>
        `).join("")
        : '<tr><td colspan="7" class="empty">No matching transactions found</td></tr>';
}

[
    "transaction-search",
    "transaction-from",
    "transaction-to",
    "transaction-type-filter"
].forEach(id => {
    const element = document.getElementById(id);

    if (element) {
        element.addEventListener("input", renderTransactions);
        element.addEventListener("change", renderTransactions);
    }
});

// --------------------------------------------------
// EXPORT TRANSACTIONS TO CSV
// --------------------------------------------------

function csvValue(value) {
    let text = String(value ?? "");

    // Reduce the risk of spreadsheet formula injection.
    if (/^[=+\-@]/.test(text)) {
        text = "'" + text;
    }

    return `"${text.replace(/"/g, '""')}"`;
}

function exportTransactions() {
    const records = getFilteredTransactions();

    if (!records.length) {
        toast("There are no transactions to export.");
        return;
    }

    const headings = [
        "Date",
        "Reference",
        "Account",
        "Related Account",
        "Type",
        "Description",
        "Amount"
    ];

    const rows = records.map(t => [
        getDate(getTransactionDate(t)),
        t.reference || "",
        t.account_number || t.account_id || "",
        t.related_account || "",
        t.transaction_type || t.type || "",
        t.description || "",
        t.amount ?? 0
    ]);

    const csv = [
        headings.map(csvValue).join(","),
        ...rows.map(row => row.map(csvValue).join(","))
    ].join("\r\n");

    const blob = new Blob(["\uFEFF" + csv], {
        type: "text/csv;charset=utf-8;"
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = "BankX_Transactions.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();

    URL.revokeObjectURL(url);

    toast("Transaction CSV exported successfully.");
}

const exportButton = document.getElementById("export-transactions");

if (exportButton) {
    exportButton.addEventListener("click", exportTransactions);
}

// --------------------------------------------------
// FRAUD DETECTION
// --------------------------------------------------

async function loadFraud() {
    try {
        const data = await request("/fraud");

        const records = Array.isArray(data)
            ? data
            : data.alerts || data.transactions || data.flags || [];

        const summary = document.getElementById("fraud-summary");

        if (summary) {
            summary.textContent = records.length
                ? `${records.length} suspicious transaction(s) detected. Please review the records below.`
                : "No suspicious transactions detected.";

            summary.className = records.length
                ? "notice warning"
                : "notice success";
        }

        const table = document.getElementById("fraud-table");

        if (table) {
            table.innerHTML = records.length
                ? records.map(t => `
                    <tr>
                        <td>${escapeHTML(t.reference || "-")}</td>
                        <td>${escapeHTML(t.account_number || t.account_id || "-")}</td>
                        <td class="amount-cell">${money(t.amount)}</td>
                        <td>${escapeHTML(
                            t.flag_reason ||
                            t.reason ||
                            t.suspicious_reason ||
                            "Flagged transaction"
                        )}</td>
                        <td>${escapeHTML(getDate(getTransactionDate(t)))}</td>
                    </tr>
                `).join("")
                : '<tr><td colspan="5" class="empty">No flagged transactions</td></tr>';
        }

    } catch (error) {
        const summary = document.getElementById("fraud-summary");

        if (summary) {
            summary.textContent = "Fraud detection unavailable: " + error.message;
            summary.className = "notice error";
        }

        toast("Fraud detection: " + error.message);
    }
}

// --------------------------------------------------
// ANALYTICS
// --------------------------------------------------

function getAnalyticsSeries(data, period) {
    const source = data[period];

    if (Array.isArray(source)) {
        return {
            labels: source.map(item =>
                item.label ??
                item.date ??
                item.month ??
                item.year ??
                item.period ??
                ""
            ),

            values: source.map(item =>
                Number(
                    item.total ??
                    item.amount ??
                    item.total_amount ??
                    item.value ??
                    item.deposit ??
                    0
                )
            )
        };
    }

    if (source && typeof source === "object") {
        return {
            labels: Object.keys(source),

            values: Object.values(source).map(value =>
                Number(
                    typeof value === "object"
                        ? value.total ?? value.amount ?? value.value ?? 0
                        : value
                )
            )
        };
    }

    if (period === "daily" && Array.isArray(data.labels)) {
        return {
            labels: data.labels,
            values: data.values || []
        };
    }

    return {
        labels: [],
        values: []
    };
}

async function loadAnalytics() {
    const message = document.getElementById("analytics-message");

    try {
        const data = await request("/analytics");
        const totals = data.totals || data;

        setText(
            "analytics-transactions",
            totals.total_transactions ?? data.total_transactions ?? 0
        );

        setText(
            "analytics-deposits",
            money(totals.total_deposits ?? data.total_deposits)
        );

        setText(
            "analytics-withdrawals",
            money(totals.total_withdrawals ?? data.total_withdrawals)
        );

        setText(
            "analytics-transfers",
            money(totals.total_transfers ?? data.total_transfers)
        );

        const selector = document.getElementById("analytics-period");
        const period = selector?.value || "daily";

        renderAnalytics(data, period);

        if (message) {
            message.textContent = "Analytics loaded successfully.";
            message.className = "notice success";
        }

    } catch (error) {
        if (message) {
            message.textContent = "Analytics unavailable: " + error.message;
            message.className = "notice error";
        }

        toast("Analytics: " + error.message);
    }
}

function renderAnalytics(data, period) {
    const series = getAnalyticsSeries(data, period);

    if (analyticsChart) {
        analyticsChart.destroy();
        analyticsChart = null;
    }

    const canvas = document.getElementById("analytics-chart");

    if (!canvas || typeof Chart === "undefined") return;

    if (!series.labels.length) {
        const message = document.getElementById("analytics-message");

        if (message) {
            message.textContent =
                `No ${period} analytics data is available.`;
            message.className = "notice warning";
        }

        return;
    }

    analyticsChart = new Chart(canvas, {
        type: "line",

        data: {
            labels: series.labels,

            datasets: [{
                label: period.charAt(0).toUpperCase() +
                    period.slice(1) + " Transaction Amount (₹)",

                data: series.values,
                borderColor: "#F26B21",
                backgroundColor: "rgba(242,107,33,0.10)",
                fill: true,
                tension: 0.3,
                pointRadius: 3,
                pointHoverRadius: 5,
                borderWidth: 2
            }]
        },

        options: {
            responsive: true,
            maintainAspectRatio: false,

            plugins: {
                legend: {
                    display: true,
                    labels: {
                        color: "#777777",
                        font: {
                            family: "Inter",
                            size: 10
                        }
                    }
                }
            },

            scales: {
                x: {
                    grid: {
                        display: false
                    },
                    ticks: {
                        color: "#888888",
                        font: {
                            family: "Inter",
                            size: 10
                        }
                    }
                },

                y: {
                    beginAtZero: true,
                    grid: {
                        color: "#EEEEEE"
                    },
                    ticks: {
                        color: "#888888",
                        callback: value =>
                            "₹" + Number(value).toLocaleString("en-IN")
                    }
                }
            }
        }
    });
}

const analyticsSelector = document.getElementById("analytics-period");

if (analyticsSelector) {
    analyticsSelector.addEventListener("change", async event => {
        try {
            const data = await request("/analytics");
            renderAnalytics(data, event.target.value);
        } catch (error) {
            toast("Analytics: " + error.message);
        }
    });
}

// --------------------------------------------------
// FINANCIAL SUMMARY
// --------------------------------------------------

async function loadSummary() {
    const output = document.getElementById("summary-output");

    if (!output) return;

    try {
        const data = await request("/reports/summary");
        const summary = data.summary || data;

        const rows = [
            ["Total Customers", summary.total_customers ?? summary.customers],
            ["Total Accounts", summary.total_accounts ?? summary.accounts],
            ["Total Transactions", summary.total_transactions ?? summary.transactions],
            ["Total Deposits", summary.total_deposits],
            ["Total Withdrawals", summary.total_withdrawals],
            ["Total Transfers", summary.total_transfers],
            ["Total Balance", summary.total_balance],
            ["Suspicious Transactions", summary.suspicious_transactions]
        ];

        output.textContent = rows
            .filter(([, value]) => value !== undefined && value !== null)
            .map(([label, value]) =>
                `${label}: ${
                    typeof value === "number" &&
                    ![
                        "Total Customers",
                        "Total Accounts",
                        "Total Transactions",
                        "Suspicious Transactions"
                    ].includes(label)
                        ? money(value)
                        : value
                }`
            )
            .join("\n") || JSON.stringify(data, null, 2);

    } catch (error) {
        output.textContent =
            "Unable to load financial summary: " + error.message;
    }
}

// --------------------------------------------------
// ADD CUSTOMER
// --------------------------------------------------

const customerForm = document.getElementById("customer-form");

if (customerForm) {
    customerForm.addEventListener("submit", async event => {
        event.preventDefault();

        const form = event.target;
        const payload = Object.fromEntries(new FormData(form).entries());

        try {
            await request("/customers", {
                method: "POST",
                body: JSON.stringify(payload)
            });

            toast("Customer registered successfully!");
            form.reset();

            await Promise.all([
                loadCustomers(),
                loadDashboard()
            ]);

        } catch (error) {
            toast("Customer: " + error.message);
        }
    });
}

// --------------------------------------------------
// CREATE ACCOUNT
// --------------------------------------------------

const accountForm = document.getElementById("account-form");

if (accountForm) {
    accountForm.addEventListener("submit", async event => {
        event.preventDefault();

        const form = event.target;
        const payload = Object.fromEntries(new FormData(form).entries());

        payload.customer_id = Number(payload.customer_id);
        payload.initial_deposit = Number(payload.initial_deposit);

        try {
            const data = await request("/accounts", {
                method: "POST",
                body: JSON.stringify(payload)
            });

            toast(
                "Account created successfully! " +
                (data.account_number || "")
            );

            form.reset();

            await Promise.all([
                loadAccounts(),
                loadDashboard(),
                loadTransactions()
            ]);

        } catch (error) {
            toast("Account: " + error.message);
        }
    });
}

// --------------------------------------------------
// DEPOSIT AND WITHDRAWAL
// --------------------------------------------------

const transactionForm = document.getElementById("transaction-form");

if (transactionForm) {
    transactionForm.addEventListener("submit", async event => {
        event.preventDefault();

        const form = event.target;
        const payload = Object.fromEntries(new FormData(form).entries());

        payload.amount = Number(payload.amount);

        const endpoint =
            payload.transaction_type === "deposit"
                ? "/deposit"
                : "/withdraw";

        delete payload.transaction_type;

        try {
            await request(endpoint, {
                method: "POST",
                body: JSON.stringify(payload)
            });

            toast("Transaction completed successfully!");
            form.reset();

            await Promise.all([
                loadTransactions(),
                loadDashboard(),
                loadAccounts()
            ]);

        } catch (error) {
            toast("Transaction: " + error.message);
        }
    });
}

// --------------------------------------------------
// FUND TRANSFER
// --------------------------------------------------

const transferForm = document.getElementById("transfer-form");

if (transferForm) {
    transferForm.addEventListener("submit", async event => {
        event.preventDefault();

        const form = event.target;
        const payload = Object.fromEntries(new FormData(form).entries());

        payload.amount = Number(payload.amount);

        try {
            const data = await request("/transfer", {
                method: "POST",
                body: JSON.stringify(payload)
            });

            toast("Fund transfer completed successfully!");

            const result = document.getElementById("transfer-result");

            if (result) {
                result.textContent =
                    `Transfer successful. Reference: ${data.reference || "Recorded"} | Amount: ${money(payload.amount)}`;

                result.className = "notice success";
            }

            form.reset();

            await Promise.all([
                loadDashboard(),
                loadAccounts(),
                loadTransactions(),
                loadFraud()
            ]);

        } catch (error) {
            toast("Transfer failed: " + error.message);

            const result = document.getElementById("transfer-result");

            if (result) {
                result.textContent = error.message;
                result.className = "notice error";
            }
        }
    });
}

// --------------------------------------------------
// ACCOUNT STATEMENT
// --------------------------------------------------

const statementForm = document.getElementById("statement-form");

if (statementForm) {
    statementForm.addEventListener("submit", async event => {
        event.preventDefault();

        const accountNumber =
            new FormData(event.target).get("account_number");

        const output = document.getElementById("statement-output");

        if (!output) return;

        output.innerHTML =
            '<div class="notice">Generating account statement...</div>';

        try {
            const data = await request(
                "/reports/statement/" + encodeURIComponent(accountNumber)
            );

            const transactions =
                data.transactions ||
                data.statement ||
                [];

            const balance =
                data.balance ??
                data.current_balance ??
                0;

            output.innerHTML = `
                <div class="statement-header">
                    <h3>BankX Account Statement</h3>
                    <p><strong>Account Number:</strong> ${escapeHTML(data.account_number || accountNumber)}</p>
                    <p><strong>Current Balance:</strong> ${money(balance)}</p>
                    <p><strong>Total Transactions:</strong> ${transactions.length}</p>
                </div>

                <div class="table-wrapper statement-table">
                    <table>
                        <thead>
                            <tr>
                                <th>Date</th>
                                <th>Reference</th>
                                <th>Type</th>
                                <th>Description</th>
                                <th class="amount-cell">Amount</th>
                            </tr>
                        </thead>

                        <tbody>
                            ${
                                transactions.length
                                    ? transactions.map(t => `
                                        <tr>
                                            <td>${escapeHTML(getDate(getTransactionDate(t)))}</td>
                                            <td>${escapeHTML(t.reference || "-")}</td>
                                            <td>${escapeHTML(t.transaction_type || t.type || "-")}</td>
                                            <td>${escapeHTML(t.description || "-")}</td>
                                            <td class="amount-cell">${getAmountHTML(t)}</td>
                                        </tr>
                                    `).join("")
                                    : '<tr><td colspan="5" class="empty">No transactions found.</td></tr>'
                            }
                        </tbody>
                    </table>
                </div>
            `;

        } catch (error) {
            output.innerHTML = `
                <div class="notice error">
                    Unable to generate statement: ${escapeHTML(error.message)}
                </div>
            `;

            toast("Statement: " + error.message);
        }
    });
}

// --------------------------------------------------
// INITIAL LOAD
// --------------------------------------------------

loadDashboard();
