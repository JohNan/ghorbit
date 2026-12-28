<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useRoute } from "vitepress";

const STORAGE_KEY = "ghorbit-docs-motion";
const paused = ref(false);
const route = useRoute();

const label = computed(() =>
  paused.value ? "Play motion" : "Pause motion",
);

function applyState(isPaused: boolean) {
  document.documentElement.dataset.motion = isPaused ? "paused" : "running";
}

onMounted(() => {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "paused") {
      paused.value = true;
      applyState(true);
      return;
    }
  } catch {
    // Ignore storage access errors in restricted browsing contexts.
  }
  applyState(false);
});

watch(
  () => route.path,
  () => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return;
    }
    if (document.documentElement.dataset.motion === "paused") {
      return;
    }
    if (!window.matchMedia("(prefers-reduced-motion: no-preference)").matches) {
      return;
    }
    const target = document.querySelector<HTMLElement>(
      ".VPDoc .content-container, .VPHome",
    );
    if (!target) {
      return;
    }
    target.classList.remove("gho-route-enter");
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        target.classList.add("gho-route-enter");
      });
    });
  },
  { flush: "post" },
);

function toggle() {
  paused.value = !paused.value;
  applyState(paused.value);
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      paused.value ? "paused" : "running",
    );
  } catch {
    // Ignore storage access errors in restricted browsing contexts.
  }
}
</script>

<template>
  <button
    type="button"
    class="gho-motion-toggle"
    :aria-label="label"
    :title="label"
    @click="toggle"
  >
    <svg
      v-if="!paused"
      aria-hidden="true"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <rect x="6" y="4" width="4" height="16" rx="1" />
      <rect x="14" y="4" width="4" height="16" rx="1" />
    </svg>
    <svg
      v-else
      aria-hidden="true"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <polygon points="6 4 20 12 6 20 6 4" />
    </svg>
  </button>
</template>
