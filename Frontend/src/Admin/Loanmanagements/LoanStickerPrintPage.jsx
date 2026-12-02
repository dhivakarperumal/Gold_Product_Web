import { useNavigate } from "react-router-dom";
import LoanStickerPrint from "./LoanStickerPrint";

export default function LoanStickerPrintPage() {
  const navigate = useNavigate();
  return <LoanStickerPrint standalone onClose={() => navigate("/admin/loans/allloans")} />;
}
