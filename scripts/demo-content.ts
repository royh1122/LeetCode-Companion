/**
 * Made-up practice content for `npm run demo` (and the README screenshots), so the demo reads like
 * real use: topic tags for the bundled Tech Interview Handbook questions, notes that match each
 * topic, and real solution code for a few questions. Written for this repo; no LeetCode content.
 */

/** Topic tags per question: the first one is the main topic, which picks the notes below. */
export const TOPICS: Record<string, string[]> = {
  "two-sum": ["Hash Table", "Array"],
  "contains-duplicate": ["Hash Table", "Array"],
  "best-time-to-buy-and-sell-stock": ["Array", "Dynamic Programming"],
  "valid-anagram": ["Hash Table", "String"],
  "valid-parentheses": ["Stack", "String"],
  "maximum-subarray": ["Dynamic Programming", "Array"],
  "product-of-array-except-self": ["Array", "Prefix Sum"],
  "3sum": ["Two Pointers", "Array", "Sorting"],
  "merge-intervals": ["Intervals", "Sorting"],
  "group-anagrams": ["Hash Table", "String"],
  "maximum-product-subarray": ["Dynamic Programming", "Array"],
  "search-in-rotated-sorted-array": ["Binary Search", "Array"],
  "reverse-linked-list": ["Linked List"],
  "linked-list-cycle": ["Linked List", "Two Pointers"],
  "container-with-most-water": ["Two Pointers", "Array"],
  "find-minimum-in-rotated-sorted-array": ["Binary Search", "Array"],
  "longest-repeating-character-replacement": ["Sliding Window", "String"],
  "longest-substring-without-repeating-characters": ["Sliding Window", "String", "Hash Table"],
  "number-of-islands": ["Graph", "Breadth-First Search", "Matrix"],
  "remove-nth-node-from-end-of-list": ["Linked List", "Two Pointers"],
  "palindromic-substrings": ["Dynamic Programming", "String"],
  "pacific-atlantic-water-flow": ["Graph", "Depth-First Search", "Matrix"],
  "minimum-window-substring": ["Sliding Window", "String", "Hash Table"],
  "invert-binary-tree": ["Tree", "Depth-First Search"],
  "validate-binary-search-tree": ["Tree", "Depth-First Search"],
  "non-overlapping-intervals": ["Intervals", "Greedy", "Sorting"],
  "construct-binary-tree-from-preorder-and-inorder-traversal": ["Tree", "Hash Table"],
  "top-k-frequent-elements": ["Heap", "Hash Table"],
  "clone-graph": ["Graph", "Hash Table"],
  "course-schedule": ["Graph", "Topological Sort"],
  "serialize-and-deserialize-binary-tree": ["Tree", "Design"],
  "binary-tree-maximum-path-sum": ["Tree", "Dynamic Programming"],
  "maximum-depth-of-binary-tree": ["Tree", "Depth-First Search"],
  "same-tree": ["Tree", "Depth-First Search"],
  "binary-tree-level-order-traversal": ["Tree", "Breadth-First Search"],
  "encode-and-decode-strings": ["String", "Design"],
  "subtree-of-another-tree": ["Tree", "Depth-First Search"],
  "lowest-common-ancestor-of-a-binary-search-tree": ["Tree", "Binary Search"],
  "implement-trie-prefix-tree": ["Trie", "Design"],
  "design-add-and-search-words-data-structure": ["Trie", "Design"],
  "kth-smallest-element-in-a-bst": ["Tree", "Depth-First Search"],
  "merge-k-sorted-lists": ["Heap", "Linked List"],
  "find-median-from-data-stream": ["Heap", "Design"],
  "insert-interval": ["Intervals", "Array"],
  "longest-consecutive-sequence": ["Hash Table", "Array"],
  "word-search-ii": ["Trie", "Backtracking", "Matrix"],
  "meeting-rooms": ["Intervals", "Sorting"],
  "meeting-rooms-ii": ["Intervals", "Heap", "Sorting"],
  "graph-valid-tree": ["Graph", "Union Find"],
  "number-of-connected-components-in-an-undirected-graph": ["Graph", "Union Find"],
  "alien-dictionary": ["Graph", "Topological Sort"],
  "climbing-stairs": ["Dynamic Programming"],
  "coin-change": ["Dynamic Programming"],
  "longest-increasing-subsequence": ["Dynamic Programming", "Binary Search"],
  "combination-sum-iv": ["Dynamic Programming"],
  "house-robber": ["Dynamic Programming"],
  "house-robber-ii": ["Dynamic Programming"],
  "decode-ways": ["Dynamic Programming", "String"],
  "unique-paths": ["Dynamic Programming", "Matrix"],
  "jump-game": ["Greedy", "Array"],
  "word-break": ["Dynamic Programming", "Hash Table"],
};

/** Session notes and problem insights, by main topic. */
export const NOTES: Record<string, string[]> = {
  "Hash Table": ["Store what I've seen in a dict; one pass is enough.", "Count with a dict, compare counts at the end."],
  Array: ["Track the best so far in one pass.", "Prefix and suffix products, no division."],
  Stack: ["Push openers, pop on a closer and check it matches."],
  "Dynamic Programming": ["dp[i] only needs dp[i-1] and dp[i-2], so two variables are enough.", "Write the recurrence first, then fill the table bottom-up.", "Keep both max and min: a negative can flip them."],
  "Two Pointers": ["Sort first, then move the pointers inwards.", "Fast and slow pointers; they meet if there's a cycle."],
  Intervals: ["Sort by start, then merge while the next start ≤ current end.", "Sort by end and greedily keep the earliest-ending one."],
  "Binary Search": ["Compare mid with the right end to find the sorted half.", "lo < hi loop, hi = mid, so it can't skip the answer."],
  "Linked List": ["Dummy head avoids the special case at the front.", "Three pointers: prev, cur, next."],
  "Sliding Window": ["Grow right; shrink left while the window is invalid.", "Window is valid while length − max count ≤ k."],
  Graph: ["BFS from each unvisited cell, mark visited as I go.", "Indegree counts + queue (Kahn's algorithm)."],
  Tree: ["Recurse with (low, high) bounds, not just parent value.", "Return depth from children, update the global best on the way up."],
  Heap: ["Min-heap of size k keeps the k largest.", "Two heaps: max-heap for the lower half, min-heap for the upper."],
  Trie: ["Node = dict of children + end flag."],
  Greedy: ["Track the furthest reachable index."],
  String: ["Length prefix before each string, so any character is safe."],
};

/** Notes for the questions that have real code below, so the pages shown in screenshots match. */
export const INSIGHTS: Record<string, string> = {
  "two-sum": "Check for the complement before storing the current value.",
  "longest-substring-without-repeating-characters": "Jump left past the last copy, but only if that copy is inside the window.",
  "3sum": "Sort, fix one number, two pointers for the rest; skip duplicates on both.",
  "coin-change": "Greedy fails; dp[a] = min over coins of dp[a - c] + 1.",
  "number-of-islands": "Mark cells visited when they enter the queue, not when they leave.",
  "merge-intervals": "Sort by start; extend with max(end), since a later interval can sit inside.",
};

export const MISTAKES = [
  "Off-by-one on the right boundary",
  "Forgot the empty input case",
  "Didn't skip duplicates after sorting",
  "Updated the answer before shrinking the window",
  "Mutated the input while iterating",
  "Returned the index instead of the value",
];

const COMPLEXITY: Record<string, [string, string]> = {
  "Hash Table": ["O(n)", "O(n)"],
  Array: ["O(n)", "O(1)"],
  Stack: ["O(n)", "O(n)"],
  "Dynamic Programming": ["O(n)", "O(n)"],
  "Two Pointers": ["O(n²)", "O(1)"],
  Intervals: ["O(n log n)", "O(n)"],
  "Binary Search": ["O(log n)", "O(1)"],
  "Linked List": ["O(n)", "O(1)"],
  "Sliding Window": ["O(n)", "O(k)"],
  Graph: ["O(V + E)", "O(V)"],
  Tree: ["O(n)", "O(h)"],
  Heap: ["O(n log k)", "O(k)"],
  Trie: ["O(L)", "O(N·L)"],
  Greedy: ["O(n)", "O(1)"],
  String: ["O(n)", "O(n)"],
};
export const complexity = (topic: string) => COMPLEXITY[topic] ?? ["O(n)", "O(n)"];

/**
 * Python attempts for a few questions: earlier attempts have a real bug, the last one is accepted.
 * Questions without an entry get a short stub named after the question.
 */
export const SOLUTIONS: Record<string, { wrong: string; right: string }> = {
  "two-sum": {
    wrong: `class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        seen = {}
        for i, x in enumerate(nums):
            seen[x] = i
            if target - x in seen:
                return [seen[target - x], i]
        return []
`,
    right: `class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        seen = {}
        for i, x in enumerate(nums):
            if target - x in seen:
                return [seen[target - x], i]
            seen[x] = i
        return []
`,
  },
  "longest-substring-without-repeating-characters": {
    wrong: `class Solution:
    def lengthOfLongestSubstring(self, s: str) -> int:
        last = {}
        best = left = 0
        for right, ch in enumerate(s):
            if ch in last:
                left = last[ch] + 1
            last[ch] = right
            best = max(best, right - left + 1)
        return best
`,
    right: `class Solution:
    def lengthOfLongestSubstring(self, s: str) -> int:
        last = {}
        best = left = 0
        for right, ch in enumerate(s):
            if ch in last and last[ch] >= left:
                left = last[ch] + 1
            last[ch] = right
            best = max(best, right - left + 1)
        return best
`,
  },
  "3sum": {
    wrong: `class Solution:
    def threeSum(self, nums: List[int]) -> List[List[int]]:
        nums.sort()
        res = []
        for i in range(len(nums) - 2):
            lo, hi = i + 1, len(nums) - 1
            while lo < hi:
                s = nums[i] + nums[lo] + nums[hi]
                if s < 0:
                    lo += 1
                elif s > 0:
                    hi -= 1
                else:
                    res.append([nums[i], nums[lo], nums[hi]])
                    lo += 1
                    hi -= 1
        return res
`,
    right: `class Solution:
    def threeSum(self, nums: List[int]) -> List[List[int]]:
        nums.sort()
        res = []
        for i in range(len(nums) - 2):
            if i and nums[i] == nums[i - 1]:
                continue
            lo, hi = i + 1, len(nums) - 1
            while lo < hi:
                s = nums[i] + nums[lo] + nums[hi]
                if s < 0:
                    lo += 1
                elif s > 0:
                    hi -= 1
                else:
                    res.append([nums[i], nums[lo], nums[hi]])
                    lo += 1
                    while lo < hi and nums[lo] == nums[lo - 1]:
                        lo += 1
                    hi -= 1
        return res
`,
  },
  "coin-change": {
    wrong: `class Solution:
    def coinChange(self, coins: List[int], amount: int) -> int:
        coins.sort(reverse=True)
        count = 0
        for c in coins:
            count += amount // c
            amount %= c
        return count if amount == 0 else -1
`,
    right: `class Solution:
    def coinChange(self, coins: List[int], amount: int) -> int:
        dp = [0] + [amount + 1] * amount
        for a in range(1, amount + 1):
            for c in coins:
                if c <= a:
                    dp[a] = min(dp[a], dp[a - c] + 1)
        return dp[amount] if dp[amount] <= amount else -1
`,
  },
  "number-of-islands": {
    wrong: `class Solution:
    def numIslands(self, grid: List[List[str]]) -> int:
        rows, cols = len(grid), len(grid[0])
        count = 0
        for r in range(rows):
            for c in range(cols):
                if grid[r][c] == "1":
                    count += 1
                    queue = deque([(r, c)])
                    while queue:
                        y, x = queue.popleft()
                        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                            ny, nx = y + dy, x + dx
                            if 0 <= ny < rows and 0 <= nx < cols and grid[ny][nx] == "1":
                                queue.append((ny, nx))
        return count
`,
    right: `class Solution:
    def numIslands(self, grid: List[List[str]]) -> int:
        rows, cols = len(grid), len(grid[0])
        count = 0
        for r in range(rows):
            for c in range(cols):
                if grid[r][c] == "1":
                    count += 1
                    grid[r][c] = "0"
                    queue = deque([(r, c)])
                    while queue:
                        y, x = queue.popleft()
                        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                            ny, nx = y + dy, x + dx
                            if 0 <= ny < rows and 0 <= nx < cols and grid[ny][nx] == "1":
                                grid[ny][nx] = "0"
                                queue.append((ny, nx))
        return count
`,
  },
  "merge-intervals": {
    wrong: `class Solution:
    def merge(self, intervals: List[List[int]]) -> List[List[int]]:
        intervals.sort()
        res = [intervals[0]]
        for start, end in intervals[1:]:
            if start < res[-1][1]:
                res[-1][1] = end
            else:
                res.append([start, end])
        return res
`,
    right: `class Solution:
    def merge(self, intervals: List[List[int]]) -> List[List[int]]:
        intervals.sort()
        res = [intervals[0]]
        for start, end in intervals[1:]:
            if start <= res[-1][1]:
                res[-1][1] = max(res[-1][1], end)
            else:
                res.append([start, end])
        return res
`,
  },
};

/** A short placeholder solution for questions without real code above. */
export function stubSolution(slug: string, attempt: number) {
  const name = slug.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase()).replace(/^\d+/, "");
  return `class Solution:\n    def ${name}(self, *args):\n        # attempt ${attempt}\n        ...\n`;
}
