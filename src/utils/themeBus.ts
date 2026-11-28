import { ref } from "vue";
import { emit, listen } from "@tauri-apps/api/event";
type Theme = "light" | "dark";
export const theme = ref<Theme>(localStorage.getItem("theme") === "dark" ? "dark" : "light");
function apply(value: Theme) {
    theme.value = value;
    localStorage.setItem("theme", value);
    document.documentElement.classList.toggle("dark", value === "dark");
}
document.documentElement.classList.toggle("dark", theme.value === "dark");
void listen<Theme>("theme_changed", ({payload}) => apply(payload));
export async function setTheme(value: Theme) {
    apply(value);
    await emit("theme_changed", value);
}
