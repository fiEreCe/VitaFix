<script setup>
import { onMounted, ref, watch } from 'vue'
import { accessRequested, cancelAccess, submitAccess } from '../../api/access'

const dialog = ref(null)
const code = ref('')
const error = ref('')
const submitting = ref(false)

function syncDialog() {
  if (accessRequested.value) {
    if (!dialog.value.open) dialog.value.showModal()
  } else {
    if (dialog.value.open) dialog.value.close()
    code.value = ''
    error.value = ''
  }
}

onMounted(syncDialog)
watch(accessRequested, syncDialog, { flush: 'post' })

function cancel() {
  if (!submitting.value) cancelAccess()
}

async function submit() {
  if (submitting.value || !code.value.trim()) return
  submitting.value = true
  error.value = ''
  try {
    await submitAccess(code.value.trim())
  } catch (failure) {
    error.value = failure.message
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <dialog ref="dialog" class="forest-theme access-dialog" aria-labelledby="access-title" @cancel.prevent="cancel">
    <form @submit.prevent="submit">
      <h2 id="access-title">实时服务需要访问码</h2>
      <label for="access-code">访问码</label>
      <input id="access-code" v-model="code" type="password" maxlength="128" autocomplete="off" autofocus required>
      <p v-if="error" class="access-error" role="alert">{{ error }}</p>
      <div class="access-actions">
        <button type="button" :disabled="submitting" @click="cancel">取消</button>
        <button class="access-submit" type="submit" :disabled="submitting || !code.trim()">
          {{ submitting ? '正在验证' : '继续' }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.access-dialog {
  width: min(26rem, calc(100% - 2rem));
  padding: 1.5rem;
  border: 1px solid var(--border-subtle);
  border-radius: 7px;
  background: var(--surface-content);
}
.access-dialog::backdrop { background: #173d3570; }
.access-dialog h2 { margin: 0 0 1rem; font-size: 1.25rem; }
.access-dialog label { display: block; margin-bottom: 0.5rem; }
.access-dialog input {
  width: 100%;
  min-height: 44px;
  padding: 0.5rem;
  border: 1px solid var(--border-strong);
  border-radius: 5px;
  font: inherit;
}
.access-actions { display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 1.25rem; }
.access-actions button {
  min-height: 44px;
  padding: 0.5rem 1rem;
  border: 1px solid var(--border-strong);
  border-radius: 5px;
  background: var(--surface-content);
  color: var(--text-primary);
}
.access-actions .access-submit { background: var(--color-primary); color: #fff; }
.access-actions button:disabled { opacity: 0.6; }
.access-dialog :is(input, button):focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.access-error { margin: 0.75rem 0 0; color: #a63d32; }
</style>
