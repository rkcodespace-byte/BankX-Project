
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field, field_validator
from typing import Optional
from decimal import Decimal, InvalidOperation
from datetime import datetime, timedelta
import sqlite3
import numpy as np
import uuid
import os

try:
    import pandas as pd
    PANDAS_AVAILABLE = True
except ImportError:
    pd = None
    PANDAS_AVAILABLE = False


app = FastAPI(
    title="BankX Banking System",
    description="Banking Transaction and Financial Analysis System",
    version="2.0"
)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "bankx.db")


# ==========================================
# DATABASE
# ==========================================

def get_db():
    db = sqlite3.connect(DB_PATH, timeout=30)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def initialize_database():
    with get_db() as db:
        db.execute("""
            CREATE TABLE IF NOT EXISTS customers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                email TEXT UNIQUE NOT NULL,
                phone TEXT NOT NULL,
                address TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
        """)

        db.execute("""
            CREATE TABLE IF NOT EXISTS accounts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                account_number TEXT UNIQUE NOT NULL,
                customer_id INTEGER NOT NULL,
                account_type TEXT NOT NULL,
                balance INTEGER DEFAULT 0,
                status TEXT DEFAULT 'ACTIVE',
                created_at TEXT NOT NULL,
                FOREIGN KEY(customer_id) REFERENCES customers(id)
            )
        """)

        db.execute("""
            CREATE TABLE IF NOT EXISTS transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                reference TEXT UNIQUE NOT NULL,
                account_id INTEGER NOT NULL,
                related_account_id INTEGER,
                transaction_type TEXT NOT NULL,
                amount INTEGER NOT NULL,
                description TEXT,
                suspicious INTEGER DEFAULT 0,
                flag_reason TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY(account_id) REFERENCES accounts(id),
                FOREIGN KEY(related_account_id) REFERENCES accounts(id)
            )
        """)


initialize_database()


# ==========================================
# VALIDATION MODELS
# ==========================================

class CustomerCreate(BaseModel):
    name: str = Field(min_length=3, max_length=100)
    email: str = Field(min_length=5, max_length=100)
    phone: str = Field(min_length=10, max_length=15)
    address: str = Field(min_length=5, max_length=250)

    @field_validator("name", "email", "phone", "address")
    @classmethod
    def clean_text(cls, value):
        return value.strip()


class AccountCreate(BaseModel):
    customer_id: int = Field(gt=0)
    account_type: str = "SAVINGS"
    initial_deposit: Decimal = Field(
        default=Decimal("0"),
        ge=0,
        max_digits=12,
        decimal_places=2
    )


class TransactionCreate(BaseModel):
    account_number: str
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    description: Optional[str] = "Banking transaction"


class TransferCreate(BaseModel):
    from_account: str
    to_account: str
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    description: Optional[str] = "Fund transfer"


# ==========================================
# HELPERS
# ==========================================

def amount_to_paise(amount, allow_zero=False):
    try:
        value = Decimal(str(amount))

        if not value.is_finite():
            raise ValueError

        if value < 0 or (value == 0 and not allow_zero):
            raise ValueError

        if value * 100 != (value * 100).to_integral_value():
            raise ValueError

        return int(value * 100)

    except (InvalidOperation, ValueError):
        raise HTTPException(400, "Invalid amount. Use up to 2 decimal places.")


def format_money(amount):
    return round(int(amount) / 100, 2)


def generate_reference():
    return "TXN" + uuid.uuid4().hex[:12].upper()


def generate_account_number(db):
    while True:
        number = "BANK" + str(uuid.uuid4().int)[:10]

        exists = db.execute(
            "SELECT id FROM accounts WHERE account_number = ?",
            (number,)
        ).fetchone()

        if not exists:
            return number


def get_account(db, account_number):
    account = db.execute("""
        SELECT * FROM accounts
        WHERE account_number = ?
    """, (account_number.strip(),)).fetchone()

    if not account:
        raise HTTPException(404, "Account not found")

    if account["status"] != "ACTIVE":
        raise HTTPException(400, "Account is not active")

    return account


def account_transaction_data(transaction, account_id=None):
    item = dict(transaction)
    item["amount"] = format_money(item["amount"])
    item["suspicious"] = bool(item["suspicious"])

    if account_id is not None:
        if item["account_id"] == account_id:
            item["direction"] = (
                "CREDIT" if item["transaction_type"] == "DEPOSIT"
                else "DEBIT"
            )
        else:
            item["direction"] = "CREDIT"

    return item


# ==========================================
# FRAUD DETECTION
# ==========================================

def detect_fraud(db, account_id, amount):
    reasons = []

    if amount >= 10000000:
        reasons.append("Large transaction: ₹1,00,000 or above")

    ten_minutes_ago = (
        datetime.now() - timedelta(minutes=10)
    ).isoformat(timespec="seconds")

    count = db.execute("""
        SELECT COUNT(*)
        FROM transactions
        WHERE account_id = ?
        AND created_at >= ?
    """, (account_id, ten_minutes_ago)).fetchone()[0]

    if count >= 4:
        reasons.append("Multiple transactions within 10 minutes")

    return reasons


def record_transaction(
    db,
    account_id,
    transaction_type,
    amount,
    related_account_id=None,
    description=""
):
    reasons = detect_fraud(db, account_id, amount)
    reference = generate_reference()

    db.execute("""
        INSERT INTO transactions (
            reference, account_id, related_account_id,
            transaction_type, amount, description,
            suspicious, flag_reason, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        reference,
        account_id,
        related_account_id,
        transaction_type,
        amount,
        (description or "").strip(),
        int(bool(reasons)),
        "; ".join(reasons),
        datetime.now().isoformat(timespec="seconds")
    ))

    return {
        "reference": reference,
        "suspicious": bool(reasons),
        "fraud_reasons": reasons
    }


# ==========================================
# FRONTEND
# ==========================================

@app.get("/")
def home():
    return FileResponse(os.path.join(BASE_DIR, "index.html"))


@app.get("/style.css")
def stylesheet():
    return FileResponse(os.path.join(BASE_DIR, "style.css"))


@app.get("/app.js")
def javascript():
    return FileResponse(os.path.join(BASE_DIR, "app.js"))


# ==========================================
# DASHBOARD
# ==========================================

@app.get("/api/dashboard")
def dashboard():
    with get_db() as db:
        customers = db.execute(
            "SELECT COUNT(*) FROM customers"
        ).fetchone()[0]

        accounts = db.execute(
            "SELECT COUNT(*) FROM accounts"
        ).fetchone()[0]

        balance = db.execute(
            "SELECT COALESCE(SUM(balance), 0) FROM accounts"
        ).fetchone()[0]

        transactions_count = db.execute(
            "SELECT COUNT(*) FROM transactions"
        ).fetchone()[0]

        deposits = db.execute("""
            SELECT COALESCE(SUM(amount), 0)
            FROM transactions
            WHERE transaction_type = 'DEPOSIT'
        """).fetchone()[0]

        suspicious = db.execute(
            "SELECT COUNT(*) FROM transactions WHERE suspicious = 1"
        ).fetchone()[0]

        recent = db.execute("""
            SELECT t.*, a.account_number
            FROM transactions t
            JOIN accounts a ON t.account_id = a.id
            ORDER BY t.id DESC
            LIMIT 8
        """).fetchall()

    recent_transactions = [
        account_transaction_data(row) for row in recent
    ]

    return {
        "customers": customers,
        "accounts": accounts,
        "total_customers": customers,
        "total_accounts": accounts,
        "total_balance": format_money(balance),
        "total_deposits": format_money(deposits),
        "transactions": transactions_count,
        "total_transactions": transactions_count,
        "suspicious_transactions": suspicious,
        "recent_transactions": recent_transactions
    }


# ==========================================
# CUSTOMER MANAGEMENT
# ==========================================

@app.post("/api/customers")
def create_customer(data: CustomerCreate):
    if data.email.count("@") != 1 or "." not in data.email.split("@")[-1]:
        raise HTTPException(400, "Invalid email address")

    if not data.phone.isdigit():
        raise HTTPException(400, "Phone number must contain digits only")

    try:
        with get_db() as db:
            cursor = db.execute("""
                INSERT INTO customers (
                    name, email, phone, address, created_at
                )
                VALUES (?, ?, ?, ?, ?)
            """, (
                data.name,
                data.email.lower(),
                data.phone,
                data.address,
                datetime.now().isoformat(timespec="seconds")
            ))

            customer_id = cursor.lastrowid

        return {
            "message": "Customer registered successfully",
            "customer_id": customer_id
        }

    except sqlite3.IntegrityError:
        raise HTTPException(400, "Email already exists")


@app.get("/api/customers")
def get_customers():
    with get_db() as db:
        rows = db.execute("""
            SELECT * FROM customers
            ORDER BY id DESC
        """).fetchall()

    return [dict(row) for row in rows]


@app.get("/api/customers/{customer_id}")
def get_customer(customer_id: int):
    with get_db() as db:
        customer = db.execute(
            "SELECT * FROM customers WHERE id = ?",
            (customer_id,)
        ).fetchone()

    if not customer:
        raise HTTPException(404, "Customer not found")

    return dict(customer)


# ==========================================
# ACCOUNT MANAGEMENT
# ==========================================

@app.post("/api/accounts")
def create_account(data: AccountCreate):
    account_type = data.account_type.upper()

    if account_type not in ["SAVINGS", "CURRENT"]:
        raise HTTPException(400, "Invalid account type")

    initial_balance = amount_to_paise(
        data.initial_deposit,
        allow_zero=True
    )

    with get_db() as db:
        customer = db.execute(
            "SELECT id FROM customers WHERE id = ?",
            (data.customer_id,)
        ).fetchone()

        if not customer:
            raise HTTPException(404, "Customer not found")

        account_number = generate_account_number(db)

        cursor = db.execute("""
            INSERT INTO accounts (
                account_number, customer_id, account_type,
                balance, status, created_at
            )
            VALUES (?, ?, ?, ?, 'ACTIVE', ?)
        """, (
            account_number,
            data.customer_id,
            account_type,
            initial_balance,
            datetime.now().isoformat(timespec="seconds")
        ))

        account_id = cursor.lastrowid

        if initial_balance > 0:
            record_transaction(
                db,
                account_id,
                "DEPOSIT",
                initial_balance,
                description="Initial account opening deposit"
            )

    return {
        "message": "Account created successfully",
        "account_number": account_number,
        "account_type": account_type,
        "initial_deposit": format_money(initial_balance),
        "balance": format_money(initial_balance)
    }


@app.get("/api/accounts")
def get_accounts():
    with get_db() as db:
        rows = db.execute("""
            SELECT
                accounts.*,
                customers.name AS customer_name
            FROM accounts
            JOIN customers ON accounts.customer_id = customers.id
            ORDER BY accounts.id DESC
        """).fetchall()

    result = []

    for row in rows:
        item = dict(row)
        item["balance"] = format_money(item["balance"])
        result.append(item)

    return result


@app.get("/api/accounts/{account_number}")
def get_account_details(account_number: str):
    with get_db() as db:
        account = get_account(db, account_number)

        customer = db.execute("""
            SELECT name, email, phone, address
            FROM customers
            WHERE id = ?
        """, (account["customer_id"],)).fetchone()

    return {
        "account_number": account["account_number"],
        "account_type": account["account_type"],
        "balance": format_money(account["balance"]),
        "status": account["status"],
        "customer_id": account["customer_id"],
        "customer": dict(customer)
    }


# ==========================================
# DEPOSIT
# ==========================================

@app.post("/api/deposit")
def deposit(data: TransactionCreate):
    amount = amount_to_paise(data.amount)

    with get_db() as db:
        account = get_account(db, data.account_number)

        db.execute("""
            UPDATE accounts
            SET balance = balance + ?
            WHERE id = ?
        """, (amount, account["id"]))

        result = record_transaction(
            db,
            account["id"],
            "DEPOSIT",
            amount,
            description=data.description
        )

        new_balance = account["balance"] + amount

    return {
        "message": "Deposit successful",
        "reference": result["reference"],
        "amount": format_money(amount),
        "balance": format_money(new_balance),
        "suspicious": result["suspicious"],
        "fraud_reasons": result["fraud_reasons"]
    }


# ==========================================
# WITHDRAWAL
# ==========================================

@app.post("/api/withdraw")
def withdraw(data: TransactionCreate):
    amount = amount_to_paise(data.amount)

    with get_db() as db:
        account = get_account(db, data.account_number)

        if account["balance"] < amount:
            raise HTTPException(400, "Insufficient account balance")

        db.execute("""
            UPDATE accounts
            SET balance = balance - ?
            WHERE id = ?
        """, (amount, account["id"]))

        result = record_transaction(
            db,
            account["id"],
            "WITHDRAWAL",
            amount,
            description=data.description
        )

        new_balance = account["balance"] - amount

    return {
        "message": "Withdrawal successful",
        "reference": result["reference"],
        "amount": format_money(amount),
        "balance": format_money(new_balance),
        "suspicious": result["suspicious"],
        "fraud_reasons": result["fraud_reasons"]
    }


# ==========================================
# FUND TRANSFER
# ==========================================

@app.post("/api/transfer")
def transfer(data: TransferCreate):
    amount = amount_to_paise(data.amount)

    if data.from_account.strip() == data.to_account.strip():
        raise HTTPException(400, "Cannot transfer to the same account")

    with get_db() as db:
        sender = get_account(db, data.from_account)
        receiver = get_account(db, data.to_account)

        if sender["balance"] < amount:
            raise HTTPException(400, "Insufficient account balance")

        db.execute("""
            UPDATE accounts
            SET balance = balance - ?
            WHERE id = ?
        """, (amount, sender["id"]))

        db.execute("""
            UPDATE accounts
            SET balance = balance + ?
            WHERE id = ?
        """, (amount, receiver["id"]))

        result = record_transaction(
            db,
            sender["id"],
            "TRANSFER",
            amount,
            receiver["id"],
            data.description
        )

    return {
        "message": "Fund transfer successful",
        "reference": result["reference"],
        "from_account": data.from_account,
        "to_account": data.to_account,
        "amount": format_money(amount),
        "sender_balance": format_money(sender["balance"] - amount),
        "receiver_balance": format_money(receiver["balance"] + amount),
        "suspicious": result["suspicious"],
        "fraud_reasons": result["fraud_reasons"]
    }


# ==========================================
# BALANCE ENQUIRY
# ==========================================

@app.get("/api/balance/{account_number}")
def check_balance(account_number: str):
    with get_db() as db:
        account = get_account(db, account_number)

    return {
        "account_number": account_number,
        "balance": format_money(account["balance"])
    }


# ==========================================
# TRANSACTION HISTORY
# ==========================================

@app.get("/api/transactions")
def get_transactions():
    with get_db() as db:
        rows = db.execute("""
            SELECT
                t.*,
                sender.account_number AS account_number,
                receiver.account_number AS related_account
            FROM transactions t
            JOIN accounts sender ON t.account_id = sender.id
            LEFT JOIN accounts receiver
                ON t.related_account_id = receiver.id
            ORDER BY t.id DESC
        """).fetchall()

    return [account_transaction_data(row) for row in rows]


@app.get("/api/transactions/{account_number}")
def account_transactions(account_number: str):
    with get_db() as db:
        account = get_account(db, account_number)

        rows = db.execute("""
            SELECT
                t.*,
                sender.account_number AS account_number,
                receiver.account_number AS related_account
            FROM transactions t
            JOIN accounts sender ON t.account_id = sender.id
            LEFT JOIN accounts receiver
                ON t.related_account_id = receiver.id
            WHERE t.account_id = ? OR t.related_account_id = ?
            ORDER BY t.id DESC
        """, (account["id"], account["id"])).fetchall()

    return [
        account_transaction_data(row, account["id"])
        for row in rows
    ]


# ==========================================
# FRAUD DETECTION
# ==========================================

@app.get("/api/fraud")
def fraud_detection():
    with get_db() as db:
        rows = db.execute("""
            SELECT
                t.*,
                accounts.account_number
            FROM transactions t
            JOIN accounts ON t.account_id = accounts.id
            WHERE t.suspicious = 1
            ORDER BY t.id DESC
        """).fetchall()

    alerts = [account_transaction_data(row) for row in rows]

    return {
        "total_suspicious": len(alerts),
        "alerts": alerts,
        "transactions": alerts
    }


# ==========================================
# FINANCIAL ANALYTICS - PANDAS + NUMPY
# ==========================================

@app.get("/api/analytics")
def financial_analytics():
    if not PANDAS_AVAILABLE:
        raise HTTPException(
            503,
            "Pandas is unavailable. Please check the Python environment."
        )

    with get_db() as db:
        rows = db.execute("""
            SELECT transaction_type, amount, created_at
            FROM transactions
            ORDER BY created_at
        """).fetchall()

    if not rows:
        return {
            "total_transactions": 0,
            "total_deposits": 0,
            "total_withdrawals": 0,
            "total_transfers": 0,
            "average_transaction": 0,
            "maximum_transaction": 0,
            "minimum_transaction": 0,
            "daily": [],
            "monthly": [],
            "yearly": []
        }

    df = pd.DataFrame([dict(row) for row in rows])

    df["amount"] = df["amount"] / 100
    df["created_at"] = pd.to_datetime(df["created_at"])

    df["date"] = df["created_at"].dt.strftime("%Y-%m-%d")
    df["month"] = df["created_at"].dt.strftime("%Y-%m")
    df["year"] = df["created_at"].dt.strftime("%Y")

    daily = (
        df.groupby("date")
        .agg(count=("amount", "count"), total=("amount", "sum"))
        .reset_index()
        .to_dict(orient="records")
    )

    monthly = (
        df.groupby("month")
        .agg(count=("amount", "count"), total=("amount", "sum"))
        .reset_index()
        .to_dict(orient="records")
    )

    yearly = (
        df.groupby("year")
        .agg(count=("amount", "count"), total=("amount", "sum"))
        .reset_index()
        .to_dict(orient="records")
    )

    deposits = df.loc[
        df["transaction_type"] == "DEPOSIT", "amount"
    ].sum()

    withdrawals = df.loc[
        df["transaction_type"] == "WITHDRAWAL", "amount"
    ].sum()

    transfers = df.loc[
        df["transaction_type"] == "TRANSFER", "amount"
    ].sum()

    return {
        "total_transactions": len(df),
        "total_deposits": round(float(deposits), 2),
        "total_withdrawals": round(float(withdrawals), 2),
        "total_transfers": round(float(transfers), 2),
        "average_transaction": round(float(np.mean(df["amount"])), 2),
        "maximum_transaction": round(float(np.max(df["amount"])), 2),
        "minimum_transaction": round(float(np.min(df["amount"])), 2),
        "daily": daily,
        "monthly": monthly,
        "yearly": yearly
    }


# ==========================================
# ACCOUNT STATEMENT
# ==========================================

@app.get("/api/reports/statement/{account_number}")
def account_statement(account_number: str):
    with get_db() as db:
        account = get_account(db, account_number)

        rows = db.execute("""
            SELECT *
            FROM transactions
            WHERE account_id = ? OR related_account_id = ?
            ORDER BY id ASC
        """, (account["id"], account["id"])).fetchall()

    running_balance = 0
    statement = []

    for row in rows:
        transaction = dict(row)

        if transaction["account_id"] == account["id"]:
            if transaction["transaction_type"] == "DEPOSIT":
                running_balance += transaction["amount"]
                direction = "CREDIT"
            else:
                running_balance -= transaction["amount"]
                direction = "DEBIT"
        else:
            running_balance += transaction["amount"]
            direction = "CREDIT"

        statement.append({
            "reference": transaction["reference"],
            "transaction_type": transaction["transaction_type"],
            "type": transaction["transaction_type"],
            "direction": direction,
            "amount": format_money(transaction["amount"]),
            "balance": format_money(running_balance),
            "created_at": transaction["created_at"],
            "date": transaction["created_at"],
            "description": transaction["description"] or "",
            "related_account_id": transaction["related_account_id"]
        })

    return {
        "account_number": account_number,
        "customer_id": account["customer_id"],
        "current_balance": format_money(account["balance"]),
        "balance": format_money(account["balance"]),
        "statement": statement,
        "transactions": statement
    }


# ==========================================
# FINANCIAL SUMMARY REPORT
# ==========================================

@app.get("/api/reports/summary")
def financial_report():
    with get_db() as db:
        customers = db.execute(
            "SELECT COUNT(*) FROM customers"
        ).fetchone()[0]

        accounts = db.execute(
            "SELECT COUNT(*) FROM accounts"
        ).fetchone()[0]

        balance = db.execute(
            "SELECT COALESCE(SUM(balance), 0) FROM accounts"
        ).fetchone()[0]

        transactions = db.execute(
            "SELECT COUNT(*) FROM transactions"
        ).fetchone()[0]

        suspicious = db.execute(
            "SELECT COUNT(*) FROM transactions WHERE suspicious = 1"
        ).fetchone()[0]

        totals = db.execute("""
            SELECT
                COALESCE(SUM(CASE
                    WHEN transaction_type = 'DEPOSIT'
                    THEN amount ELSE 0 END), 0) AS deposits,

                COALESCE(SUM(CASE
                    WHEN transaction_type = 'WITHDRAWAL'
                    THEN amount ELSE 0 END), 0) AS withdrawals,

                COALESCE(SUM(CASE
                    WHEN transaction_type = 'TRANSFER'
                    THEN amount ELSE 0 END), 0) AS transfers

            FROM transactions
        """).fetchone()

    return {
        "report_generated": datetime.now().isoformat(timespec="seconds"),
        "total_customers": customers,
        "total_accounts": accounts,
        "total_bank_balance": format_money(balance),
        "total_transactions": transactions,
        "total_deposits": format_money(totals["deposits"]),
        "total_withdrawals": format_money(totals["withdrawals"]),
        "total_transfers": format_money(totals["transfers"]),
        "suspicious_transactions": suspicious
    }


# ==========================================
# ERROR HANDLING
# ==========================================

@app.exception_handler(Exception)
async def general_exception_handler(request, exc):
    print("Unexpected error:", str(exc))

    return JSONResponse(
        status_code=500,
        content={"detail": "An unexpected server error occurred"}
    )


# ==========================================
# START SERVER
# ==========================================

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        app,
        host="127.0.0.1",
        port=8000
    )
