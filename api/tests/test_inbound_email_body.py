"""The text of a forwarded email that extract() reads (#76): its body, never its attachments.

The forwarded block stays in, with the original's Date: line, so the model can read
the date from it. Code never fills a date in itself (ADR 0007).
"""

from email.message import EmailMessage

from travel_tabby_api.inbound_email import body_text

FORWARDED_PLAIN = """\
FYI

---------- Forwarded message ---------
From: Harbor View Inn <stays@harborview.example>
Date: Sun, Feb 14, 2027 at 9:12 AM
Subject: Your stay is confirmed

Total charged: $1,234.50
"""

FORWARDED_HTML = """\
<html><head><style>p { color: red; }</style><script>alert("hi")</script></head><body>
<div dir="ltr">FYI<br><br><div class="gmail_quote">---------- Forwarded message ---------<br>
From: <strong>Harbor View Inn</strong> &lt;stays@harborview.example&gt;<br>
Date: Sun, Feb 14, 2027 at 9:12&nbsp;AM<br>Subject: Your stay is confirmed<br></div>
<table><tr><td>Total charged:</td><td>$1,234.50</td></tr></table>
<p>Fish &amp; chips included</p></div></body></html>
"""


def email(*, plain: str | None = None, html: str | None = None) -> EmailMessage:
    message = EmailMessage()
    message["From"] = "owner@example.com"
    message["Subject"] = "Fwd: Your stay is confirmed"
    if plain is not None:
        message.set_content(plain)
    if html is not None:
        if plain is None:
            message.set_content(html, subtype="html")
        else:
            message.add_alternative(html, subtype="html")
    return message


def lines(text: str | None) -> list[str]:
    assert text is not None
    return [line.strip() for line in text.splitlines() if line.strip()]


def test_a_plain_text_body_comes_back_as_it_is_forwarded_block_and_all():
    assert body_text(bytes(email(plain=FORWARDED_PLAIN))).strip() == FORWARDED_PLAIN.strip()


def test_the_plain_text_part_is_preferred_over_the_html_one():
    text = body_text(bytes(email(plain=FORWARDED_PLAIN, html="<p>Something else entirely</p>")))

    assert "Something else entirely" not in text
    assert "Total charged: $1,234.50" in text


def test_an_html_only_body_is_turned_into_text_a_line_per_line_break_or_block():
    assert lines(body_text(bytes(email(html=FORWARDED_HTML)))) == [
        "FYI",
        "---------- Forwarded message ---------",
        "From: Harbor View Inn <stays@harborview.example>",
        "Date: Sun, Feb 14, 2027 at 9:12 AM",
        "Subject: Your stay is confirmed",
        "Total charged: $1,234.50",
        "Fish & chips included",
    ]


def test_styles_and_scripts_are_not_text():
    text = body_text(bytes(email(html=FORWARDED_HTML)))

    assert "color" not in text
    assert "alert" not in text


def test_attachments_are_ignored_even_text_ones():
    message = email(plain=FORWARDED_PLAIN)
    message.add_attachment("Total charged: $99,999.00", filename="notes.txt")
    message.add_attachment(b"%PDF-1.7", maintype="application", subtype="pdf", filename="booking.pdf")

    text = body_text(bytes(message))

    assert "$99,999.00" not in text
    assert "PDF" not in text
    assert "Total charged: $1,234.50" in text


def test_an_email_with_only_attachments_has_no_body():
    message = EmailMessage()
    message.add_attachment(b"%PDF-1.7", maintype="application", subtype="pdf", filename="booking.pdf")

    assert body_text(bytes(message)) is None
