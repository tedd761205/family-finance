import re


def classify_credit_card_entry(description: str | None, transaction_type: str | None) -> dict:
    """Return a conservative human-review hint for a credit-card statement row.

    This is descriptive only: it never changes the imported amount or accounting
    direction, and it is not a substitute for issuer-specific validation.
    """
    text = re.sub(r"\s+", " ", (description or "").casefold()).strip()
    rules = (
        (
            "payment",
            r"繳款|繳卡費|卡費繳款|信用卡繳款|自動扣繳|自動扣款|自動轉帳繳款|網路繳款|本行帳戶繳款|他行帳戶繳款|臨櫃繳款|超商繳款|auto(?:matic)? payment|payment received|payment thank you|payment applied",
            "繳款／自動扣繳",
            "income",
        ),
        (
            "refund",
            r"退款|退貨|退刷|刷退|退回|沖正|沖銷|取消交易|refund|chargeback|reversal|reversed",
            "退款／退刷",
            "income",
        ),
        (
            "fee",
            r"年費|手續費|服務費|循環信用利息|利息|違約金|逾期費|遲延利息|調閱費|annual fee|service fee|interest|late fee|foreign transaction fee",
            "手續費／年費／利息",
            "expense",
        ),
        (
            "cash_advance",
            r"預借現金|現金預借|cash advance",
            "預借現金",
            "expense",
        ),
        (
            "installment",
            r"分期|期付款|installment|instalment",
            "分期款",
            "expense",
        ),
    )
    matched = next((item for item in rules if re.search(item[1], text, re.I)), None)
    if matched:
        kind, _, label, expected_direction = matched
    elif transaction_type == "expense":
        kind, label, expected_direction = "charge", "消費／費用（摘要未細分）", "expense"
    elif transaction_type == "income":
        kind, label, expected_direction = "other_credit", "其他折抵（待確認）", "income"
    else:
        kind, label, expected_direction = "unknown", "待確認", None

    direction_mismatch = bool(
        expected_direction
        and transaction_type in {"income", "expense"}
        and transaction_type != expected_direction
    )
    if direction_mismatch:
        hint = "摘要關鍵字與帳單金額方向不一致，請核對原始帳單"
    elif kind == "other_credit":
        hint = "只能確認欠款減少，無法只靠摘要判斷是繳款、退款或其他折抵"
    elif kind == "unknown":
        hint = "資料方向不足，請檢查欄位對應與原始帳單"
    else:
        hint = "依帳單摘要關鍵字初步辨識，仍請核對原始帳單"

    return {
        "kind": kind,
        "label": label,
        "hint": hint,
        "needs_review": direction_mismatch or kind in {"other_credit", "unknown"},
    }
