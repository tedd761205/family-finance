from pathlib import Path


def test_google_login_releases_focus_from_hidden_sign_in_iframe():
    app_js = Path(__file__).resolve().parents[1] / "static" / "app.js"
    source = app_js.read_text(encoding="utf-8")

    assert "const focusInsideAuth=Boolean(authView&&activeElement&&authView.contains(activeElement));" in source
    assert 'if(focusInsideAuth&&typeof activeElement.blur==="function")' in source
    assert "appView.focus({preventScroll:true})" in source
    assert 'recordLoginTrace("google-iframe-focus-released")' in source


def test_load_app_tracks_overlapping_session_bootstraps():
    app_js = Path(__file__).resolve().parents[1] / "static" / "app.js"
    source = app_js.read_text(encoding="utf-8")

    assert 'activeLoads.push({id:loadGeneration,source:isFreshGoogleLogin?"google":"stored-session"' in source
    assert "state.activeLoads=state.activeLoads.filter(item=>item.id!==loadGeneration);" in source
    assert 'recordLoginTrace("app-init; session-token="+loginState.sessionTokenPresent)' in source
    assert "loginState.sessionTokenPresent=Boolean(requestToken);" in source
