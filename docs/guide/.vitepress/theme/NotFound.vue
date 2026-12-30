<!--
  The guide's 404, in place of VitePress's own, which has no main landmark and names its link with other words than it
  shows (axe: landmark-one-main, region, label-content-name-mismatch).
-->
<script setup lang="ts">
import { withBase } from 'vitepress'
</script>

<template>
  <main class="NotFound vp-doc">
    <h1>Page not found</h1>
    <p>There’s nothing at this address in the user guide.</p>
    <p><a :href="withBase('/')">Go to the docs home</a></p>
  </main>
</template>

<style scoped>
.NotFound {
  max-width: 46rem;
  margin: 0 auto;
  padding: 64px 24px 96px;
}

h1 {
  margin-bottom: 16px;
}
</style>
