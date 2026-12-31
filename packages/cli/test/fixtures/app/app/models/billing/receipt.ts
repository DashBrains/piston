import { Text } from '../../../config/text'

// A second class named Invoice makes the production bundle rename one.
class Invoice {
  label = 'local'
}

class Receipt {
  invoice = new Invoice()
  text = new Text()
}

// This Greeting comes from the other file, not from app/services.
export { Text as Greeting } from '../../../config/text'
export { Receipt }
