"use strict";
document.addEventListener("DOMContentLoaded",async()=>{const auth=await requireRole("teacher");if(!auth)return;location.replace("/admin/accounts");});
