/* ==========================================================================
   login.js — Event Verse ✦ Email & Password Auth (Sign In / Create Account)
   ========================================================================== */
(function () {
  'use strict';

  let authMode = 'signin'; // 'signin' | 'signup'

  function evaluateStrength(pw) {
    let score = 0;
    if (pw.length >= 6) score += 1;
    if (pw.length >= 10) score += 1;
    if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
    if (/\d/.test(pw)) score += 1;
    if (/[^A-Za-z0-9]/.test(pw)) score += 1;

    if (!pw) return { pct: 0, label: 'Empty', color: 'var(--accent-coral)' };
    if (score <= 2) return { pct: 34, label: 'Weak', color: 'var(--accent-coral)' };
    if (score <= 4) return { pct: 68, label: 'Medium', color: 'var(--accent-amber)' };
    return { pct: 100, label: 'Strong ✦', color: 'var(--accent-lime)' };
  }

  document.addEventListener('DOMContentLoaded', async () => {
    if (CES.scene3d) {
      CES.scene3d.mountScene('login-3d-canvas', 'hero');
    }

    const authCard = document.getElementById('auth-glass-card');
    const modeBtns = document.querySelectorAll('.auth-mode-btn');
    const signupExtra = document.getElementById('signup-extra-fields');
    const signupRoleSelect = document.getElementById('signup-role');
    const nameInput = document.getElementById('login-name');
    const emailInput = document.getElementById('login-email');
    const pwInput = document.getElementById('login-password');
    const pwToggleBtn = document.getElementById('pw-toggle-btn');
    const pwEyeOpen = document.getElementById('pw-eye-open');
    const pwEyeClosed = document.getElementById('pw-eye-closed');
    const pwStrengthWrap = document.getElementById('pw-strength-wrap');
    const pwStrengthBar = document.getElementById('pw-strength-bar');
    const pwStrengthLabel = document.getElementById('pw-strength-label');
    const rollInput = document.getElementById('login-roll');
    const deptInput = document.getElementById('login-dept');
    const coordGroup = document.getElementById('coordinator-event-group');
    const errorBanner = document.getElementById('auth-error-banner');
    const submitBtn = document.getElementById('login-submit-btn');
    const submitLabel = submitBtn.querySelector('.btn-label');
    const form = document.getElementById('login-form');
    const forgotBtn = document.getElementById('forgot-pw-btn');
    const sessionBanner = document.getElementById('active-session-banner');

    // Cursor 3D tilt (max 6deg) on the floating auth glass card
    const reduced = CES.motion && CES.motion.prefersReducedMotion();
    if (!reduced && authCard) {
      const col = authCard.parentElement;
      col.addEventListener('pointermove', (e) => {
        if (window.innerWidth <= 960) return;
        const rect = authCard.getBoundingClientRect();
        const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width - 0.5) * 2));
        const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height - 0.5) * 2));
        authCard.style.transform = `rotateX(${(-ny * 5.5).toFixed(2)}deg) rotateY(${(nx * 5.5).toFixed(2)}deg)`;
      });
      col.addEventListener('pointerleave', () => {
        authCard.style.transform = 'rotateX(0deg) rotateY(0deg)';
      });
    }

    // Active session resume banner
    const existingSession = CES.api.getSessionSync();
    if (existingSession) {
      sessionBanner.classList.remove('hidden');
      sessionBanner.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; width:100%; gap:10px; flex-wrap:wrap;">
          <span>Signed in as <strong>${CES.common.escapeHtml(existingSession.name)}</strong></span>
          <a href="${CES.common.getRoleHome(existingSession.role)}" class="btn btn-primary btn-sm">Resume ✦</a>
        </div>
      `;
    }

    function clearError() {
      errorBanner.textContent = '';
      form.querySelectorAll('.is-invalid').forEach((el) => el.classList.remove('is-invalid'));
    }

    function showError(msg, inputEl) {
      errorBanner.textContent = msg;
      if (inputEl) {
        inputEl.classList.remove('is-invalid');
        void inputEl.offsetWidth;
        inputEl.classList.add('is-invalid');
        inputEl.focus();
      }
      CES.common.showToast(msg, 'error');
    }

    function updateStrengthUI() {
      const val = pwInput.value;
      const shouldShow = authMode === 'signup' || val.length > 0;
      pwStrengthWrap.classList.toggle('hidden', !shouldShow);
      const { pct, label, color } = evaluateStrength(val);
      pwStrengthBar.style.width = `${pct}%`;
      pwStrengthBar.style.backgroundColor = color;
      pwStrengthLabel.textContent = label;
      pwStrengthLabel.style.color = color;
    }

    function applyMode(mode) {
      authMode = mode;
      modeBtns.forEach((b) => {
        const active = b.dataset.mode === mode;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      signupExtra.classList.toggle('hidden', mode !== 'signup');
      pwInput.setAttribute('autocomplete', mode === 'signup' ? 'new-password' : 'current-password');
      submitLabel.textContent = mode === 'signup' ? 'Create Account ✦' : 'Sign In ✦';
      clearError();
      updateStrengthUI();
    }

    modeBtns.forEach((b) => b.addEventListener('click', () => applyMode(b.dataset.mode)));

    if (signupRoleSelect) {
      signupRoleSelect.addEventListener('change', () => {
        coordGroup.classList.toggle('hidden', signupRoleSelect.value !== 'coordinator');
      });
    }

    pwInput.addEventListener('input', () => {
      clearError();
      updateStrengthUI();
    });
    emailInput.addEventListener('input', clearError);
    nameInput.addEventListener('input', clearError);

    pwToggleBtn.addEventListener('click', () => {
      const isHidden = pwInput.type === 'password';
      pwInput.type = isHidden ? 'text' : 'password';
      pwEyeOpen.classList.toggle('hidden', isHidden);
      pwEyeClosed.classList.toggle('hidden', !isHidden);
      pwToggleBtn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
    });

    forgotBtn.addEventListener('click', async () => {
      const targetEmail = emailInput.value.trim();
      if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
        showError('Enter your email address above first so we can send reset instructions.', emailInput);
        return;
      }
      try {
        const res = await CES.api.requestPasswordReset(targetEmail);
        CES.common.showToast(res.message, 'info');
      } catch (err) {
        CES.common.showToast(err.message || 'Unable to send reset request.', 'error');
      }
    });

    applyMode('signin');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearError();

      const email = emailInput.value.trim();
      const password = pwInput.value;
      const fullName = nameInput.value.trim();

      if (authMode === 'signup' && fullName.length < 2) {
        showError('Please enter your full name (at least 2 characters).', nameInput);
        return;
      }

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        showError('Please enter a valid email address.', emailInput);
        return;
      }

      if (authMode === 'signup') {
        if (!password || password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
          showError('Password must be at least 8 characters and include both letters and numbers.', pwInput);
          return;
        }
      } else if (!password || password.length < 6) {
        showError('Please enter your account password.', pwInput);
        return;
      }

      submitBtn.disabled = true;
      submitBtn.classList.add('is-loading');

      try {
        let user;
        if (authMode === 'signup') {
          user = await CES.api.registerWithPassword({
            name: fullName,
            email,
            password,
            role: signupRoleSelect.value,
            rollNo: rollInput.value.trim(),
            department: deptInput.value
          });
        } else {
          user = await CES.api.loginWithPassword(email, password);
        }

        submitBtn.classList.remove('is-loading');
        submitBtn.classList.add('is-done');

        setTimeout(() => {
          window.location.href = CES.common.getRoleHome(user.role);
        }, 320);
      } catch (err) {
        submitBtn.disabled = false;
        submitBtn.classList.remove('is-loading');
        showError(err.message || 'Authentication failed.', pwInput);
      }
    });
  });
})();
