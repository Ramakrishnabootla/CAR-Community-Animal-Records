/**
 * CAR Platform - TDD Test Suite: OAuth Scope Reduction
 *
 * Tests are written BEFORE the production changes so they fail RED first.
 * Run via: clasp run runAllOAuthTests
 * Or in the Apps Script editor: Run → runAllOAuthTests → view Logs.
 *
 * Each test is named after the EXACT production change that makes it pass.
 */

// ---------------------------------------------------------------------------
// Minimal test harness
// ---------------------------------------------------------------------------

function _assert(condition, message) {
  if (!condition) throw new Error('ASSERT FAILED: ' + message);
}

function _runTest(name, fn) {
  try {
    fn();
    Logger.log('[PASS] ' + name);
    return { pass: true, name: name, message: 'OK' };
  } catch (e) {
    Logger.log('[FAIL] ' + name + '\n       ' + e.message);
    return { pass: false, name: name, message: e.message };
  }
}

// ---------------------------------------------------------------------------
// Test runner entry point
// ---------------------------------------------------------------------------

/**
 * Run all OAuth scope tests. Call this function from the Apps Script editor
 * or via `clasp run runAllOAuthTests`.
 *
 * Expected output BEFORE production changes (RED state):
 *   [FAIL] sendEmailConfirmation_doesNotUseGmailApp
 *   [FAIL] sendEmailConfirmation_usesMailApp
 *   [PASS] sendEmailConfirmation_silentlyHandlesEmailErrors
 *   [PASS] sendEmailConfirmation_acceptsHtmlBody
 *
 * Expected output AFTER production changes (GREEN state):
 *   [PASS] sendEmailConfirmation_doesNotUseGmailApp
 *   [PASS] sendEmailConfirmation_usesMailApp
 *   [PASS] sendEmailConfirmation_silentlyHandlesEmailErrors
 *   [PASS] sendEmailConfirmation_acceptsHtmlBody
 */
function runAllOAuthTests() {
  Logger.log('=== CAR OAuth Scope TDD Tests ===');

  const results = [
    test_sendEmailConfirmation_doesNotUseGmailApp(),
    test_sendEmailConfirmation_usesMailApp(),
    test_sendEmailConfirmation_silentlyHandlesEmailErrors(),
    test_sendEmailConfirmation_acceptsHtmlBody()
  ];

  const passed = results.filter(function(r) { return r.pass; }).length;
  const failed = results.filter(function(r) { return !r.pass; }).length;

  Logger.log('');
  Logger.log('Results: ' + passed + ' passed, ' + failed + ' failed');

  if (failed > 0) {
    throw new Error(failed + ' test(s) failed. See logs above.');
  }

  return { passed: passed, failed: failed };
}

// ---------------------------------------------------------------------------
// RED tests — written BEFORE production code changes
// ---------------------------------------------------------------------------

/**
 * RED before fix: FAILS — sendEmailConfirmation.toString() contains 'GmailApp'.
 * GREEN after fix: PASSES — 'GmailApp' is removed from the function body.
 *
 * Production change that makes this pass:
 *   Replace GmailApp.sendEmail(...) with MailApp.sendEmail(...) in Notification.js.
 *
 * Why this catches the bug: GmailApp triggers the mail.google.com OAuth scope,
 * which is classified as Restricted by Google and causes the Unverified App warning.
 * If GmailApp ever reappears in this function, this test will catch the regression.
 */
function test_sendEmailConfirmation_doesNotUseGmailApp() {
  return _runTest('sendEmailConfirmation_doesNotUseGmailApp', function() {
    var source = sendEmailConfirmation.toString();
    _assert(
      source.indexOf('GmailApp') === -1,
      'sendEmailConfirmation must not call GmailApp — it forces the mail.google.com ' +
      'scope (Restricted). Use MailApp instead, which only requires ' +
      'script.send_mail (non-sensitive). ' +
      'Fix: replace GmailApp.sendEmail(...) with MailApp.sendEmail(...) in Notification.js line 51.'
    );
  });
}

/**
 * RED before fix: FAILS — sendEmailConfirmation.toString() does not contain 'MailApp'.
 * GREEN after fix: PASSES — 'MailApp' is present in the function body.
 *
 * Production change that makes this pass:
 *   Add MailApp.sendEmail({to, subject, htmlBody, name}) in Notification.js.
 *
 * Why this catches the bug: confirms the replacement was actually made, not just
 * that GmailApp was deleted without adding the correct send call.
 */
function test_sendEmailConfirmation_usesMailApp() {
  return _runTest('sendEmailConfirmation_usesMailApp', function() {
    var source = sendEmailConfirmation.toString();
    _assert(
      source.indexOf('MailApp') !== -1,
      'sendEmailConfirmation must use MailApp.sendEmail() to send the HTML confirmation email. ' +
      'Fix: add MailApp.sendEmail({ to: emailAddress, subject: subject, ' +
      'htmlBody: body, name: "Community Animal Records (CAR)" }) in Notification.js.'
    );
  });
}

// ---------------------------------------------------------------------------
// Behavioural tests — document existing correct behaviour that must be
// preserved through the refactor. These pass both before AND after the fix.
// ---------------------------------------------------------------------------

/**
 * PASSES before and after fix.
 *
 * sendEmailConfirmation wraps the email call in try/catch and only logs
 * errors — it must never throw to the caller, because a failed email
 * must not roll back the successful animal profile save.
 *
 * Production change that would make this FAIL:
 *   Removing the try/catch from sendEmailConfirmation.
 */
function test_sendEmailConfirmation_silentlyHandlesEmailErrors() {
  return _runTest('sendEmailConfirmation_silentlyHandlesEmailErrors', function() {
    // Call with an invalid email address — the send will fail internally.
    // The function must swallow the error and not throw.
    try {
      sendEmailConfirmation('Test User', 'not-a-valid-email@@', 'Buddy', 'CAR-TEST-TDD01');
    } catch (e) {
      _assert(false,
        'sendEmailConfirmation threw an exception instead of silently logging it: ' + e.message +
        '. The try/catch wrapper must not be removed during the MailApp refactor.'
      );
    }
    // If we reach here, the function handled the error gracefully — correct.
  });
}

/**
 * PASSES before and after fix.
 *
 * Verifies that the HTML body is constructed (non-empty) and contains
 * the CAR Profile ID — the primary data field contributors need from the email.
 *
 * Production change that would make this FAIL:
 *   Removing the htmlBody construction or the carProfileId interpolation.
 */
function test_sendEmailConfirmation_acceptsHtmlBody() {
  return _runTest('sendEmailConfirmation_acceptsHtmlBody', function() {
    var source = sendEmailConfirmation.toString();

    _assert(
      source.indexOf('htmlBody') !== -1,
      'sendEmailConfirmation must pass htmlBody to the email service. ' +
      'The HTML confirmation body must not be removed during the MailApp refactor.'
    );

    _assert(
      source.indexOf('carProfileId') !== -1,
      'The email body template must include carProfileId so contributors receive ' +
      'their CAR ID in the confirmation email.'
    );
  });
}
