import { Outlet } from "react-router-dom";
import Navbar from "./Components/CommenComponents/Navbar";
import Header from "./Components/CommenComponents/Header";
import Footer from "./Components/CommenComponents/Footer";

import "react-toastify/dist/ReactToastify.css";
import ScrollToTop from "./Components/CommenComponents/ScrollToTop";
import ScrollNavigator from "./Components/CommenComponents/ScrollNavigator";

function App() {
  return (
    <section>
      <Header />
      <Navbar />
      <ScrollToTop/>
      <ScrollNavigator/>
      <Outlet />
      <Footer />
    </section>
  );
}

export default App;

