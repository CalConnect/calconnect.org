<script setup lang="ts">
import { ref } from 'vue'

// Vue island port of the render-function NewsSearch from the Jekyll site's
// application.js (same behavior, now as an SFC).
export interface SearchPost {
  title: string
  url: string
  date: string
  excerpt?: string
  categories?: string[]
}

const props = defineProps<{ postsData: SearchPost[] }>()

const query = ref('')
const results = ref<SearchPost[]>([])

const formatCategory = (cat: string) =>
  cat.replace(/-/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase())

const doSearch = () => {
  const q = query.value.toLowerCase()
  if (!q || q.length < 2) {
    results.value = []
    return
  }
  results.value = props.postsData
    .filter((post) =>
      post.title.toLowerCase().includes(q) ||
      (post.excerpt && post.excerpt.toLowerCase().includes(q)) ||
      (post.categories && post.categories.some((c) => c.toLowerCase().includes(q))),
    )
    .slice(0, 10)
}
</script>

<template>
  <div class="mb-8">
    <div class="relative">
      <input
        v-model="query"
        type="search"
        placeholder="Search news..."
        class="w-full px-4 py-3 pl-10 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent"
        @input="doSearch"
      />
      <svg class="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
    </div>
    <div v-if="results.length > 0" class="mt-4 space-y-4">
      <a
        v-for="post in results"
        :key="post.url"
        :href="post.url"
        class="block p-5 rounded-xl bg-gray-50 dark:bg-gray-800/30 hover:bg-gray-100 dark:hover:bg-gray-800/50 border border-gray-200 dark:border-gray-700 hover:border-primary-300 dark:hover:border-primary-600 transition-all group min-h-[100px]"
      >
        <div class="flex items-start gap-4">
          <div class="flex-shrink-0 text-sm text-gray-500 dark:text-gray-400 font-mono w-28 pt-0.5">{{ post.date }}</div>
          <div class="flex-1 min-w-0">
            <h3 class="font-semibold text-gray-900 dark:text-white group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors text-base">{{ post.title }}</h3>
            <p class="text-sm text-gray-600 dark:text-gray-400 mt-1.5 line-clamp-2">{{ (post.excerpt ?? '').slice(0, 100) }}</p>
            <div v-if="post.categories && post.categories.length" class="flex flex-wrap gap-1.5 mt-2.5">
              <span
                v-for="cat in post.categories.slice(0, 3)"
                :key="cat"
                class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-400 group-hover:bg-primary-100 group-hover:dark:bg-primary-900/30 group-hover:text-primary-700 group-hover:dark:text-primary-300 transition-colors"
              >{{ formatCategory(cat) }}</span>
            </div>
          </div>
          <svg class="w-5 h-5 text-gray-400 group-hover:text-primary-500 group-hover:translate-x-1 transition-all flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"/></svg>
        </div>
      </a>
    </div>
    <div v-else-if="query.length >= 2" class="text-center py-8">
      <p class="text-gray-500 dark:text-gray-400">No results found for "{{ query }}"</p>
    </div>
  </div>
</template>
