from pathlib import Path


def test_google_login_releases_focus_from_hidden_sign_in_iframe():
    app_js = Path(__file__).resolve().parents[1] / "static" / "app.js"
    source = app_js.read_text(encoding="utf-8")

    assert "const focusInsideAuth=Boolean(authView&&activeElement&&authView.contains(activeElement));" in source
    assert 'if(focusInsideAuth&&typeof activeElement.blur==="function")' in source
    assert "appView.focus({preventScroll:true})" in source
    assert 'recordLoginTrace("google-iframe-focus-released")' in source
