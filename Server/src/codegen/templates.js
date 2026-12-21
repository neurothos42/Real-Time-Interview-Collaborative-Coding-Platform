'use strict';
/**
 * Static source fragments emitted into generated judge programs. They are the Java text
 * blocks from the original generators, processed with Java text-block semantics.
 */
const java = {
  resetStaticState: String.raw`    private static void resetStaticState() {
        try {
            for (java.lang.reflect.Field f : Main.class.getDeclaredFields()) {
                if (java.lang.reflect.Modifier.isStatic(f.getModifiers())
                        && !java.lang.reflect.Modifier.isFinal(f.getModifiers())) {
                    f.setAccessible(true);
                    Class<?> t = f.getType();
                    if (!t.isPrimitive()) {
                        Object val = f.get(null);
                        if (val instanceof java.util.Collection) {
                            ((java.util.Collection<?>) val).clear();
                        } else if (val instanceof java.util.Map) {
                            ((java.util.Map<?, ?>) val).clear();
                        } else {
                            f.set(null, null);
                        }
                    } else if (t == int.class || t == long.class || t == short.class || t == byte.class) {
                        f.set(null, 0);
                    } else if (t == double.class || t == float.class) {
                        f.set(null, 0.0);
                    } else if (t == boolean.class) {
                        f.set(null, false);
                    } else if (t == char.class) {
                        f.set(null, '\0');
                    }
                }
            }
        } catch (Throwable ignored) {
        }
    }

`,
  formatResult: String.raw`    private static String formatResult(Object obj) {
        if (obj == null) return "null";
        if (obj instanceof String) {
            return "\"" + obj + "\"";
        }
        if (obj instanceof Character) {
            return "'" + obj + "'";
        }
        if (obj instanceof Boolean || obj instanceof Number) {
            return obj.toString();
        }
        if (obj instanceof int[]) {
            return Arrays.toString((int[]) obj);
        }
        if (obj instanceof long[]) {
            return Arrays.toString((long[]) obj);
        }
        if (obj instanceof double[]) {
            return Arrays.toString((double[]) obj);
        }
        if (obj instanceof boolean[]) {
            return Arrays.toString((boolean[]) obj);
        }
        if (obj instanceof char[]) {
            char[] arr = (char[]) obj;
            StringBuilder sb = new StringBuilder();
            sb.append("[");
            for (int i = 0; i < arr.length; i++) {
                if (i > 0) sb.append(", ");
                sb.append("'").append(arr[i]).append("'");
            }
            sb.append("]");
            return sb.toString();
        }
        if (obj instanceof Object[]) {
            StringBuilder sb = new StringBuilder();
            sb.append("[");
            Object[] arr = (Object[]) obj;
            for (int i = 0; i < arr.length; i++) {
                if (i > 0) sb.append(", ");
                sb.append(formatResult(arr[i]));
            }
            sb.append("]");
            return sb.toString();
        }
        if (obj instanceof Collection<?>) {
            StringBuilder sb = new StringBuilder();
            sb.append("[");
            int i = 0;
            for (Object item : (Collection<?>) obj) {
                if (i > 0) sb.append(", ");
                sb.append(formatResult(item));
                i++;
            }
            sb.append("]");
            return sb.toString();
        }
        if (obj instanceof ListNode) {
            return formatListNode((ListNode) obj);
        }
        return obj.toString();
    }

`,
  dataStructureHelpers: String.raw`    private static ListNode buildListNode(int[] vals) {
        if (vals == null || vals.length == 0) return null;
        ListNode dummy = new ListNode(0);
        ListNode curr = dummy;
        for (int v : vals) {
            curr.next = new ListNode(v);
            curr = curr.next;
        }
        return dummy.next;
    }

    private static ListNode[] buildListNodeArray(int[][] arrs) {
        if (arrs == null) return new ListNode[]{};
        ListNode[] res = new ListNode[arrs.length];
        for (int i = 0; i < arrs.length; i++) {
            res[i] = buildListNode(arrs[i]);
        }
        return res;
    }

    private static String formatListNode(ListNode head) {
        if (head == null) return "[]";
        StringBuilder sb = new StringBuilder();
        sb.append("[");
        ListNode curr = head;
        java.util.Set<ListNode> visited = java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>());
        int count = 0;
        while (curr != null && count < 10000) {
            if (!visited.add(curr)) {
                break;
            }
            if (count > 0) sb.append(",");
            sb.append(curr.val);
            curr = curr.next;
            count++;
        }
        sb.append("]");
        return sb.toString();
    }

`,
  listNodeClass: String.raw`class ListNode {
    public int val;
    public ListNode next;
    public ListNode() {}
    public ListNode(int val) { this.val = val; }
    public ListNode(int val, ListNode next) { this.val = val; this.next = next; }
}
`,
};

const python = {
  helpers: String.raw`def _build_list_node(vals):
    if not vals:
        return None
    head = ListNode(vals[0])
    curr = head
    for v in vals[1:]:
        curr.next = ListNode(v)
        curr = curr.next
    return head

def _build_list_node_vector(arrs):
    if not arrs:
        return []
    return [_build_list_node(arr) for arr in arrs]

def _list_node_to_list(head):
    res = []
    visited = set()
    curr = head
    count = 0
    while curr is not None and count < 10000:
        if id(curr) in visited:
            break
        visited.add(id(curr))
        res.append(curr.val)
        curr = curr.next
        count += 1
    return res

def _serialize(val, is_list_node=False):
    if is_list_node and val is None:
        return "[]"
    if isinstance(val, ListNode):
        return json.dumps(_list_node_to_list(val), separators=(',', ':'))
    if isinstance(val, (list, tuple)):
        if val and isinstance(val[0], ListNode):
            return json.dumps([_list_node_to_list(node) for node in val], separators=(',', ':'))
        return json.dumps(val, separators=(',', ':'))
    if isinstance(val, bool):
        return "true" if val else "false"
    if val is None:
        return "[]"
    return json.dumps(val, separators=(',', ':'))

`,
  safeExec: String.raw`try:
    _compiled = compile(_user_code, '<string>', 'exec')
    exec(_compiled, globals())
except SyntaxError as _e:
    sys.stdout.write(f"SyntaxError: {_e}\n")
    sys.exit(0)
except Exception as _e:
    sys.stdout.write(f"CompilationError: {_e}\n")
    sys.exit(0)

`,
};

module.exports = { java, python };
