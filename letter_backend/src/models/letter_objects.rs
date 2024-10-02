
use serde::Deserialize;

#[derive(Deserialize)]
pub struct QuestionAnswer {
    pub questions: Vec<String>,  
    pub answers: Vec<String>,  
}


#[derive(Deserialize)]
pub struct FormDetails {    
    date_of_letter:String,
    receiver_name:String,
    receiver_details:String,
    subject_of_letter:String,
    sender:String,
    conforme:String,
    content:String,
}
impl FormDetails {
    pub fn to_vector(&self) -> Vec<String> {
        vec![
            self.date_of_letter.clone(),
            self.receiver_name.clone(),
            self.receiver_details.clone(),
            self.subject_of_letter.clone(),
            self.sender.clone(),
            self.conforme.clone(),
            self.content.clone(),
        ]
    }
}