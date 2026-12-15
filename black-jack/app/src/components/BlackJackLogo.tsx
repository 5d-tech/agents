import styles from "./BlackJackLogo.module.css";

type BlackJackLogoProps = {
  variant?: "classic" | "felt";
  className?: string;
};

export default function BlackJackLogo({
  variant = "classic",
  className = "",
}: BlackJackLogoProps) {
  return (
    <span className={`${styles.logo} ${styles[variant]} ${className}`}>
      Black Jack
    </span>
  );
}
