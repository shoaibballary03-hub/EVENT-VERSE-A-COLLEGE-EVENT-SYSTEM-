/* ==========================================================================
   profile.js — Event Verse ✦ Universal Profile Page (All Dashboards)
   ========================================================================== */
(function () {
  'use strict';

  const PRESET_DESIGNATIONS = new Set([
    'Student',
    'Assistant Professor',
    'Associate Professor',
    'Professor',
    'HOD (Head of Department)',
    'Dean',
    'Principal',
    'Event Coordinator',
    'Club President',
    'Lab Instructor'
  ]);

  function cropSquareAvatar(file, size = 320) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read image file.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file.'));
        img.onload = () => {
          const minSide = Math.min(img.width, img.height);
          const sx = Math.floor((img.width - minSide) / 2);
          const sy = Math.floor((img.height - minSide) / 2);
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function calculateAgeText(dobStr) {
    if (!dobStr) return '';
    const dob = new Date(dobStr);
    if (Number.isNaN(dob.getTime())) return '';
    const now = new Date();
    let age = now.getFullYear() - dob.getFullYear();
    const mDiff = now.getMonth() - dob.getMonth();
    if (mDiff < 0 || (mDiff === 0 && now.getDate() < dob.getDate())) {
      age--;
    }
    return age >= 0 && age <= 120 ? `Age: ${age} years` : '';
  }

  function initialsOf(name) {
    const parts = String(name || 'U').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const session = CES.common.requireAuth(['student', 'organizer', 'coordinator', 'admin']);
    if (!session) return;

    CES.common.renderNavbar('profile');
    CES.common.renderFooter();

    const homeUrl = CES.common.getRoleHome(session.role);
    document.getElementById('profile-back-link').href = homeUrl;
    document.getElementById('profile-home-btn').href = homeUrl;

    const form = document.getElementById('profile-form');
    const nameEl = document.getElementById('prof-name');
    const emailEl = document.getElementById('prof-email');
    const phoneEl = document.getElementById('prof-phone');
    const dobEl = document.getElementById('prof-dob');
    const ageHintEl = document.getElementById('prof-age-hint');
    const desigEl = document.getElementById('prof-designation');
    const customDesigWrap = document.getElementById('prof-custom-designation-wrap');
    const customDesigEl = document.getElementById('prof-custom-designation');
    const deptEl = document.getElementById('prof-dept');
    const rollEl = document.getElementById('prof-roll');
    const yearEl = document.getElementById('prof-year');
    const bioEl = document.getElementById('prof-bio');
    const roleBadgeEl = document.getElementById('profile-role-badge');

    const avatarBox = document.getElementById('avatar-preview-box');
    const dropzone = document.getElementById('avatar-dropzone');
    const fileInput = document.getElementById('avatar-file-input');
    const removeAvatarBtn = document.getElementById('remove-avatar-btn');
    const previewName = document.getElementById('card-preview-name');
    const previewDesig = document.getElementById('card-preview-designation');
    const previewMeta = document.getElementById('card-preview-meta');
    const saveBtn = document.getElementById('save-profile-btn');
    const logoutBtn = document.getElementById('profile-logout-btn');

    let currentAvatar = '';

    function getEffectiveDesignation() {
      if (desigEl.value === 'Other') {
        return customDesigEl.value.trim();
      }
      return desigEl.value;
    }

    function refreshPreviewCard() {
      const nameVal = nameEl.value.trim() || 'Member';
      const desigVal = getEffectiveDesignation() || session.role;
      const deptVal = deptEl.value;
      const rollVal = rollEl.value.trim().toUpperCase();

      previewName.textContent = nameVal;
      previewDesig.textContent = desigVal;
      previewMeta.textContent = [deptVal, rollVal, phoneEl.value.trim()].filter(Boolean).join(' • ');

      if (currentAvatar) {
        avatarBox.innerHTML = `<img src="${CES.common.escapeHtml(currentAvatar)}" alt="${CES.common.escapeHtml(
          nameVal
        )}" />`;
      } else {
        avatarBox.textContent = initialsOf(nameVal);
      }

      ageHintEl.textContent = calculateAgeText(dobEl.value);
    }

    function populateForm(profile) {
      nameEl.value = profile.name || '';
      emailEl.value = profile.email || '';
      phoneEl.value = profile.phone || '';
      dobEl.value = profile.dob || '';
      deptEl.value = profile.department || 'CSE';
      rollEl.value = profile.rollNo || '';
      yearEl.value = profile.year || (profile.role === 'student' ? '1st Year' : 'Faculty / Staff');
      bioEl.value = profile.bio || '';
      roleBadgeEl.textContent = String(profile.role || 'student').toUpperCase();

      const savedDesig = profile.designation || '';
      if (!savedDesig) {
        desigEl.value = profile.role === 'student' ? 'Student' : '';
      } else if (PRESET_DESIGNATIONS.has(savedDesig)) {
        desigEl.value = savedDesig;
        customDesigWrap.classList.add('hidden');
      } else {
        desigEl.value = 'Other';
        customDesigWrap.classList.remove('hidden');
        customDesigEl.value = savedDesig;
      }

      currentAvatar = profile.profilePicture || '';
      refreshPreviewCard();
    }

    try {
      const profile = await CES.api.getProfile();
      populateForm(profile || session);
    } catch {
      populateForm(session);
    }

    desigEl.addEventListener('change', () => {
      customDesigWrap.classList.toggle('hidden', desigEl.value !== 'Other');
      refreshPreviewCard();
    });

    [nameEl, phoneEl, dobEl, customDesigEl, deptEl, rollEl].forEach((el) => {
      el.addEventListener('input', refreshPreviewCard);
    });

    async function handleAvatarFile(file) {
      if (!file.type.startsWith('image/')) {
        CES.common.showToast('Please select a valid image file (JPG, PNG, WebP).', 'error');
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        CES.common.showToast('Profile image must be 5 MB or smaller.', 'error');
        return;
      }
      try {
        currentAvatar = await cropSquareAvatar(file, 320);
        refreshPreviewCard();
        CES.common.showToast('Profile photo ready — click Save Profile to apply.', 'info');
      } catch (err) {
        CES.common.showToast(err.message || 'Could not process image.', 'error');
      }
    }

    dropzone.addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', async (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      const file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) await handleAvatarFile(file);
    });
    fileInput.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) await handleAvatarFile(file);
    });

    removeAvatarBtn.addEventListener('click', () => {
      currentAvatar = '';
      fileInput.value = '';
      refreshPreviewCard();
    });

    logoutBtn.addEventListener('click', CES.common.logoutUser);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      form.querySelectorAll('.is-invalid').forEach((el) => el.classList.remove('is-invalid'));

      const name = nameEl.value.trim();
      const phoneDigits = phoneEl.value.replace(/\D/g, '');
      const designation = getEffectiveDesignation();

      if (name.length < 2) {
        nameEl.classList.add('is-invalid');
        CES.common.showToast('Please enter your full name.', 'error');
        nameEl.focus();
        return;
      }

      if (phoneDigits.length < 10 || phoneDigits.length > 15) {
        phoneEl.classList.add('is-invalid');
        CES.common.showToast('Please enter a valid 10–15 digit mobile number.', 'error');
        phoneEl.focus();
        return;
      }

      if (!designation) {
        (desigEl.value === 'Other' ? customDesigEl : desigEl).classList.add('is-invalid');
        CES.common.showToast('Please select or enter your campus designation.', 'error');
        return;
      }

      if (dobEl.value) {
        const dobDate = new Date(dobEl.value);
        if (dobDate > new Date()) {
          dobEl.classList.add('is-invalid');
          CES.common.showToast('Date of birth cannot be in the future.', 'error');
          return;
        }
      }

      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';

      try {
        await CES.api.updateProfile({
          name,
          phone: phoneDigits,
          dob: dobEl.value || '',
          designation,
          department: deptEl.value,
          rollNo: rollEl.value.trim().toUpperCase(),
          year: yearEl.value,
          bio: bioEl.value.trim(),
          profilePicture: currentAvatar
        });

        CES.common.renderNavbar('profile');
        CES.common.showToast('Profile saved successfully ✦', 'success');
      } catch (err) {
        CES.common.showToast(err.message || 'Failed to update profile.', 'error');
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Profile ✦';
      }
    });
  });
})();
