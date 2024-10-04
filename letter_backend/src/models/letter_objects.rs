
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
    pub fn to_vector(&self) -> Vec<&str> {
        vec![
            &self.date_of_letter,
            &self.receiver_name,
            &self.receiver_details,
            &self.subject_of_letter,
            &self.sender,
            &self.conforme,
            &self.content,
        ]
    }
}
